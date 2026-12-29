/// <reference types="node" />
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as domain from '../src/domain.ts';
import * as endpoint from '../src/endpoint.ts';

const host = 'https://phone.example.test';
const other = 'https://other.example.test';
const token = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDE_-';
const message = 'Order coffee beans';
const checked = () => Response.json({ model: 'gpt-testing' });
const filed = () =>
  Response.json({
    items: [
      {
        type: 'task',
        title: message,
        raw: message,
        cleaned: message,
        confidence: 1,
        question: null,
        tags: [],
        links: [],
        event: null,
        topic: null,
        task: { due: null, priority: 'normal', bucket: null },
      },
    ],
  });

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

type Request = {
  url: string;
  method: string;
  redirect: string;
  credentials: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
};
type Prompt = { title: string; detail: string; cancel: () => void; dismiss: () => void; send: () => void };
const file = new URL('../src/gpt.ts', import.meta.url);
const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

// Each test gets an isolated instance. Never load a network or storage module.
function phone(
  options: {
    stored?: string;
    prompt?: (p: Prompt) => void;
    receive?: (request: Request) => Promise<Response>;
    read?: () => Promise<void>;
    write?: () => Promise<void>;
    remove?: () => Promise<void>;
  } = {},
) {
  const requests: Request[] = [],
    changes: string[] = [];
  let stored = options.stored ?? null;
  const modules: Record<string, unknown> = {
    './domain': domain,
    './endpoint': endpoint,
    'react-native': {
      Alert: {
        alert(
          title: string,
          detail: string,
          buttons: { text: string; style?: string; onPress: () => void }[],
          config: { cancelable: boolean; onDismiss: () => void },
        ) {
          assert.equal(config.cancelable, true);
          assert.equal(buttons.length, 2);
          assert.equal(buttons[0].style, 'cancel');
          assert.equal(buttons[1].text, 'Send to OpenAI');
          const prompt = {
            title,
            detail,
            cancel: buttons[0].onPress,
            dismiss: config.onDismiss,
            send: buttons[1].onPress,
          };
          if (options.prompt) options.prompt(prompt);
          else prompt.send();
        },
      },
    },
    'expo/fetch': {
      fetch: async (url: string, init: Omit<Request, 'url'>) => {
        const request = { ...init, url };
        requests.push(request);
        if (options.receive) return options.receive(request);
        return url.endsWith('/check') ? checked() : filed();
      },
    },
    'expo-secure-store': {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 42,
      getItemAsync: async () => {
        const snapshot = stored;
        await options.read?.();
        return snapshot;
      },
      setItemAsync: async (_key: string, value: string, settings: { keychainAccessible: number }) => {
        assert.equal(settings.keychainAccessible, 42);
        await options.write?.();
        changes.push('set');
        stored = value;
      },
      deleteItemAsync: async () => {
        await options.remove?.();
        changes.push('delete');
        stored = null;
      },
    },
  };
  const exports = {};
  runInNewContext(
    outputText,
    {
      exports,
      AbortController,
      setTimeout,
      clearTimeout,
      require(id: string) {
        assert.ok(Object.hasOwn(modules, id), 'Unexpected import ' + id);
        return modules[id];
      },
    },
    { filename: file.pathname },
  );
  return { api: exports as typeof import('../src/gpt.ts'), requests, changes, stored: () => stored };
}

test('only an explicitly linked origin receives the selected capture, mode and time zone', async () => {
  const { api, requests, stored } = phone();
  assert.equal(await api.connected(host), false);
  assert.equal(await api.connect(host + '/', token), host);
  assert.equal(await api.connected(host), true);
  assert.equal(await api.connected(other), false);
  await assert.rejects(api.organize(other, message, 'Task'), /Reconnect/);
  const result = await api.organize(host, message, 'Task');
  assert.ok(result);
  const [task] = result;
  assert.equal(task.raw, message);
  assert.deepEqual(
    requests.map((r) => r.url),
    [host + '/v1/check', host + '/v1/classify'],
  );
  assert.deepEqual(JSON.parse(requests[0].body), {});
  assert.deepEqual(JSON.parse(requests[1].body), {
    message,
    mode: 'Task',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  for (const request of requests) {
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.equal(request.credentials, 'omit');
    assert.equal(request.headers.Authorization, 'Bearer ' + token);
  }
  await api.disconnect();
  assert.equal(stored(), null);
  await assert.rejects(api.organize(host, message, 'Task'));
  assert.equal(requests.length, 2);
});

test('GPT consent names the recipient and destination without displaying the token or capture', async () => {
  const seen: Prompt[] = [];
  const { api, requests } = phone({
    prompt(p) {
      seen.push(p);
      if (seen.length === 1) p.cancel();
      else if (seen.length === 2) p.dismiss();
      else p.send();
    },
  });
  await api.connect(host, token);
  assert.equal(seen.length, 0);
  assert.equal(await api.organize(host, message, 'Task'), null);
  assert.equal(await api.organize(host, message, 'Task'), null);
  assert.equal(requests.length, 1); // only the explicit gateway check
  assert.ok(await api.organize(host, message, 'Task'));
  assert.equal(requests.length, 2);
  assert.equal(seen.length, 3);
  for (const p of seen) {
    assert.match(p.title, /OpenAI/);
    for (const piece of [host, 'full text', 'Task', Intl.DateTimeFormat().resolvedOptions().timeZone]) {
      assert.ok(p.detail.includes(piece));
    }
    assert.ok(!p.detail.includes(token) && !p.detail.includes(message));
  }
});

test('approving an old prompt cannot send after disconnect or reconnection', async () => {
  const shown = gate();
  let answer!: () => void;
  const { api, requests } = phone({
    stored: JSON.stringify({ url: host, token }),
    prompt(p) {
      answer = p.send;
      shown.release();
    },
  });
  const waiting = api.organize(host, message, 'Task');
  await shown.wait;
  assert.equal(requests.length, 0);
  await api.disconnect();
  await api.connect(other, token);
  answer();
  await assert.rejects(waiting, /connection changed/);
  assert.deepEqual(
    requests.map((r) => r.url),
    [other + '/v1/check'],
  );
});

test('a late successful check cannot save a credential after disconnect', async () => {
  const reply = gate();
  const { api, requests, changes, stored } = phone({
    receive: async () => {
      await reply.wait;
      return checked();
    },
  });
  const pending = api.connect(host, token);
  await api.disconnect();
  assert.equal(requests[0].signal.aborted, true);
  reply.release();
  await assert.rejects(pending);
  assert.deepEqual(changes, ['delete']);
  assert.equal(stored(), null);
  assert.equal(await api.connected(host), false);
});

test('only the latest connection can persist when checks resolve out of order', async () => {
  const first = gate();
  const { api, changes, requests } = phone({
    receive: async (r) => {
      if (r.url.startsWith(host)) await first.wait;
      return checked();
    },
  });
  const pending = api.connect(host, token);
  assert.equal(await api.connect(other, token), other);
  first.release();
  await assert.rejects(pending);
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(await api.connected(host), false);
  assert.equal(await api.connected(other), true);
  assert.deepEqual(changes, ['set']);
});

test('malformed stored tokens, invalid gateway replies and server errors fail closed', async () => {
  for (const stored of ['{', JSON.stringify({ url: host, token: null })]) {
    const { api, requests } = phone({ stored });
    assert.equal(await api.connected(host), false);
    await assert.rejects(api.organize(host, message, 'Auto'), /Reconnect/);
    assert.equal(requests.length, 0);
  }
  for (const response of [
    Response.json({ model: 'unknown' }),
    new Response('private response', { status: 429 }),
    new Response('private response', { status: 502 }),
  ]) {
    const { api, changes } = phone({ receive: async () => response });
    await assert.rejects(
      api.connect(host, token),
      (error: Error) => !error.message.includes('private response') && !error.message.includes(token),
    );
    assert.deepEqual(changes, []);
  }
});

test('disconnect deletes the token after a noncancelable native write finishes', async () => {
  const writing = gate(),
    finish = gate();
  const { api, changes, stored } = phone({
    write: async () => {
      writing.release();
      await finish.wait;
    },
  });
  const pending = api.connect(host, token);
  await writing.wait;
  const removal = api.disconnect();
  assert.equal(await api.connected(host), false);
  finish.release();
  await Promise.all([assert.rejects(pending), removal]);
  assert.deepEqual(changes, ['set', 'delete']);
  assert.equal(stored(), null);
});

test('a superseded native write cannot survive a failed replacement check', async () => {
  const writing = gate(),
    finish = gate();
  let deny = true;
  const { api, stored } = phone({
    write: async () => {
      writing.release();
      await finish.wait;
    },
    receive: async (r) =>
      deny && r.url.startsWith(other) ? new Response('private response', { status: 401 }) : checked(),
  });
  const pending = api.connect(host, token);
  await writing.wait;
  await assert.rejects(api.connect(other, token), /^Error: Connection refused\. Check your Synapse token\.$/);
  finish.release();
  await assert.rejects(pending);
  assert.equal(stored(), null);
  deny = false;
  assert.equal(await api.connect(other, token), other);
  assert.equal(await api.connected(other), true);
  assert.equal(await api.connected(host), false);
});

test('a delayed secure storage read cannot authorize a request after disconnect', async () => {
  const reading = gate(),
    finish = gate();
  const { api, requests } = phone({
    stored: JSON.stringify({ url: host, token }),
    read: async () => {
      reading.release();
      await finish.wait;
    },
  });
  const pending = api.organize(host, message, 'Task');
  await reading.wait;
  await api.disconnect();
  finish.release();
  await assert.rejects(pending);
  assert.equal(requests.length, 0);
});

test('disconnect aborts a pending classification and discards a late result', async () => {
  const sent = gate(),
    reply = gate();
  const { api, requests } = phone({
    stored: JSON.stringify({ url: host, token }),
    receive: async () => {
      sent.release();
      await reply.wait;
      return filed();
    },
  });
  const pending = api.organize(host, message, 'Task');
  await sent.wait;
  await api.disconnect();
  assert.equal(requests[0].signal.aborted, true);
  reply.release();
  await assert.rejects(pending);
  assert.equal(requests.length, 1);
});

test('failed deletion stays offline and can be retried before reconnecting', async () => {
  let fail = true;
  const { api, requests, stored } = phone({
    stored: JSON.stringify({ url: host, token }),
    remove: async () => {
      if (fail) throw new Error('device locked');
    },
  });
  await assert.rejects(api.disconnect(), /device locked/);
  await assert.rejects(api.organize(host, message, 'Task'));
  assert.equal(await api.connected(host), false);
  assert.equal(requests.length, 0);
  fail = false;
  await api.disconnect();
  assert.equal(stored(), null);
  assert.equal(await api.connect(other, token), other);
});
