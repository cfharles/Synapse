/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEntry, parseCapture } from '../src/domain.ts';
import { origin, readGatewayReply, validToken } from '../src/endpoint.ts';
import { fresh, markdown, readWorkspace, repository, type Workspace } from '../src/workspace.ts';

const now = new Date(2028, 1, 28, 12);
const entry = (message: string, id: string) => makeEntry(parseCapture(message, 'Auto', now)[0], id, now);
const task = entry('Task: Order coffee beans tomorrow', 'private-task-id');
const token = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDE_-';
const host = 'https://phone.example.test';

test('only an absent workspace starts fresh, malformed data never silently resets', () => {
  const first = readWorkspace(null);
  first.entries.push(task);
  assert.deepEqual(readWorkspace(null), fresh());
  const valid = { ...first, onboarded: true, draft: 'Here is my draft 🌿', gateway: host };
  assert.deepEqual(readWorkspace(JSON.stringify(valid)), valid);
  for (const raw of ['', '{', 'null', '[]', '{}']) assert.throws(() => readWorkspace(raw));
  for (const fields of [
    { version: 2 },
    { calendar: 'yes' },
    { reminders: 1 },
    { theme: 'blue' },
    { gateway: {} },
    { gateway: 'http://phone.example.test' },
    { gateway: host + '?token=' + token },
    { draft: null },
    { entries: [task, task] },
    { entries: [{ ...task, due: '2028-02-31' }] },
    { entries: [{ ...task, id: '' }] },
  ])
    assert.throws(() => readWorkspace(JSON.stringify({ ...valid, ...fields })));
});

test('a slow draft write finishes before the next save reads the draft and files it', async () => {
  const writes: Workspace[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const save = repository(fresh(), async (json) => {
    writes.push(readWorkspace(json));
    if (writes.length === 1) await gate;
  });
  const typing = save((prev) => ({ ...prev, draft: task.raw }));
  const filing = save((prev) => {
    assert.equal(prev.draft, task.raw);
    return { ...prev, draft: '', entries: [...prev.entries, task] };
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(writes, [{ ...fresh(), draft: task.raw }]);
  release();
  const [typed, filed] = await Promise.all([typing, filing]);
  assert.deepEqual(writes, [typed, filed]);
  assert.deepEqual(filed, { ...fresh(), entries: [task] });
});

test('failed save keeps the last persisted draft and a later change can still commit', async () => {
  let stored: string | null = null;
  const save = repository(fresh(), async (json) => {
    if (readWorkspace(json).entries.length) throw new Error('disk full');
    stored = json;
  });
  await save((prev) => ({ ...prev, draft: task.raw }));
  const failed = save((prev) => ({ ...prev, entries: [task], draft: '' }));
  const retry = save((prev) => ({ ...prev, theme: 'dark' }));
  await assert.rejects(failed, /disk full/);
  assert.deepEqual(await retry, { ...fresh(), draft: task.raw, theme: 'dark' });
  assert.deepEqual(readWorkspace(stored), await retry);
});

test('invalid changes and thrown transforms skip persistence and leave the queue usable', async () => {
  const writes: string[] = [];
  const save = repository({ ...fresh(), entries: [task] }, async (json) => {
    writes.push(json);
  });
  await assert.rejects(save((prev) => ({ ...prev, entries: [...prev.entries, task] })));
  await assert.rejects(
    save(() => {
      throw new Error('edit canceled');
    }),
    /edit canceled/,
  );
  assert.equal(writes.length, 0);
  const result = await save((prev) => ({ ...prev, onboarded: true }));
  assert.deepEqual(result.entries, [task]);
  assert.deepEqual(writes.map(readWorkspace), [result]);
});

test('connections accept only bare HTTPS domain origins with valid ports', () => {
  assert.equal(origin(' HTTPS://Phone.Example.Test/ '), host);
  assert.equal(origin(host + ':8443/'), host + ':8443');
  for (const input of [
    '',
    'http://phone.example.test',
    'https://localhost',
    'https://127.0.0.1',
    'https://user:pass@phone.example.test',
    'https://invalid..test',
    'https://-invalid.test',
    host + '/v1/check',
    host + '/?x=1',
    host + '#section',
    host + ':0',
    host + ':65536',
    'https://' + ('a'.repeat(60) + '.').repeat(5) + 'test',
  ])
    assert.throws(() => origin(input));
});

test('gateway token format rejects provider keys, wrong length, and unsafe characters', () => {
  assert.equal(validToken(token), true);
  for (const candidate of [
    '',
    null,
    [token],
    'a'.repeat(43),
    'sk-' + token.slice(3),
    'SK-' + token.slice(3),
    token.slice(1),
    token + 'a',
    token.slice(1) + '/',
    token.slice(1) + ' ',
    token.slice(1) + '\n',
  ])
    assert.equal(validToken(candidate), false);
});

const jsonHeaders = () => new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
const bytes = (text: string) => new TextEncoder().encode(text);
const chunks = (...parts: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });

test('gateway accepts a 96 KiB JSON reply with a multibyte character split across chunks', async () => {
  const data = { title: 'Café 🌱' };
  const encoded = bytes(JSON.stringify(data));
  const padding = bytes(' '.repeat(96 * 1024 - encoded.length));
  const body = chunks(encoded.subarray(0, -3), encoded.subarray(-3), padding);
  assert.deepEqual(await readGatewayReply({ headers: jsonHeaders(), body }), data);
  assert.equal(body.locked, false);
});

test('gateway rejects wrong media types, oversized declared lengths, invalid UTF-8 and malformed JSON', async () => {
  for (const type of ['', 'text/html', 'application/jsonp', 'application/json; charset=ascii']) {
    const headers = new Headers({ 'content-type': type });
    await assert.rejects(readGatewayReply({ headers, body: chunks(bytes('{}')) }));
  }
  const headers = jsonHeaders();
  headers.set('content-length', String(96 * 1024 + 1));
  await assert.rejects(readGatewayReply({ headers, body: chunks(bytes('{}')) }));
  for (const body of [null, chunks(bytes('{')), chunks(new Uint8Array([34, 255, 34]))]) {
    await assert.rejects(readGatewayReply({ headers: jsonHeaders(), body }));
  }
});

test('gateway stops reading as soon as streamed bytes exceed the limit', async () => {
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(96 * 1024));
      controller.enqueue(new Uint8Array(1));
      // The writer intentionally never finishes its reply.
    },
    cancel() {
      canceled = true;
    },
  });
  const headers = jsonHeaders();
  headers.set('content-length', '10');
  await assert.rejects(readGatewayReply({ headers, body }), /too large/);
  assert.equal(canceled, true);
  assert.equal(body.locked, false);
});

test('offline Markdown includes selected entries and excludes settings, draft, IDs and credentials', () => {
  const event = entry('Event: Meet Kim tomorrow at 9am for 30 minutes', 'private-event-id');
  const note = entry('Note: Buy Arabica #Café [[Coffee]]', 'private-note-id');
  const workspace = {
    ...fresh(),
    name: 'private-owner',
    gateway: host,
    draft: 'private-draft',
    token,
    entries: [
      { ...task, done: true, pinned: true, waiting: true, priority: 'high' as const },
      { ...event, location: 'Kitchen', notificationId: 'private-reminder-id' },
      { ...note, title: 'Coffee notes', token },
    ],
  };
  const text = markdown(workspace.entries);
  for (const expected of [
    '# Synapse',
    'Pinned',
    '- [x] Order coffee beans',
    '2028-02-29',
    'high',
    'Waiting',
    '09:00',
    '30 min',
    'Kitchen',
    'Coffee notes',
    '#café',
    '[[Coffee]]',
    note.raw,
    task.raw,
  ])
    assert.ok(text.includes(expected), expected);
  for (const secret of [workspace.name, workspace.draft, host, token, 'private-']) {
    assert.equal(text.includes(secret), false);
  }
});
