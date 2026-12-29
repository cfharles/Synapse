import { test, beforeEach, afterEach } from "node:test";
import { once } from "node:events";
import assert from "node:assert/strict";
import http from "node:http";
import { createMobileGateway, generateMobileToken } from "../src/mobileGateway.js";

const key = "sk-project-synthetic-do-not-use";
const token = generateMobileToken();
const message = "Water the lemon tree tomorrow";
const body = { message, timeZone: "Pacific/Kiritimati", mode: "Task" };
const task = {
  type: "task", raw: message, title: "Lemon tree", cleaned: "Water the lemon tree",
  confidence: 1, question: null, tags: [], links: [], event: null, topic: null,
  task: { due: null, priority: "normal", bucket: null },
};
const output = items => JSON.stringify({
  status: "completed", output: [{ type: "message", content: [
    { type: "output_text", text: JSON.stringify({ items }) },
  ] }],
});
const env = ["OPENAI_API_KEY", "OPENAI_MODEL", "SYNAPSE_MOCK", "SYNAPSE_MOBILE_TOKEN"];
const original = new Map(env.map(k => [k, process.env[k]]));

beforeEach(() => {
  delete process.env.SYNAPSE_MOCK;
  process.env.OPENAI_API_KEY = key;
  process.env.SYNAPSE_MOBILE_TOKEN = token;
  process.env.OPENAI_MODEL = "gpt-testing";
});

afterEach(() => {
  for (const [k,v] of original) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

// All HTTP is over a temporary loopback socket. fetch is replaced before
// the gateway starts, so even successful requests never reach a provider.
async function fixture(t, provider = () => new Response(output([task]))) {
  t.mock.method(globalThis, "fetch", provider);
  const server = createMobileGateway();
  t.after(() => new Promise(resolve => server.close(resolve)));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (options = {}) => new Promise((resolve, reject) => {
    const { path = "/v1/classify", method = "POST", data = body, headers = {}, stream = false } = options;
    const req = http.request({
      hostname: "127.0.0.1", port: server.address().port, agent: false, path, method,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Forwarded-Proto": "https", Authorization: "Bearer " + token, ...headers,
      },
    }, res => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", chunk => text += chunk);
      res.on("end", () => {
        try {
          assert.equal(res.headers["cache-control"], "no-store");
          assert.equal(res.headers["access-control-allow-origin"], undefined);
          assert.ok(!text.includes(key) && !text.includes(token));
          resolve({ status: res.statusCode, data: JSON.parse(text) });
        } catch (error) { reject(error); }
      });
    });
    req.on("error", reject);
    req.setTimeout(8000, () => req.destroy(new Error("Local gateway test timed out")));
    if (stream) req.write(" ");
    req.end(typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data));
  });
}

test("gateway requires an independent token, GPT credentials and valid model", () => {
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(generateMobileToken(), token);
  for (const [k, v] of [
    ["OPENAI_API_KEY", ""], ["SYNAPSE_MOCK","1"], ["SYNAPSE_MOBILE_TOKEN", "a".repeat(43)],
    ["SYNAPSE_MOBILE_TOKEN", key], ["SYNAPSE_MOBILE_TOKEN", ""], ["OPENAI_MODEL", key],
  ]) {
    const old = process.env[k];
    process.env[k] = v;
    assert.throws(createMobileGateway, error => !error.message.includes(key) && !error.message.includes(token));
    if (old === undefined) delete process.env[k];
    else process.env[k] = old;
  }
});

test("check validates configuration without an OpenAI call and exposes only the model", async t => {
  const request = await fixture(t);
  const check = { path: "/v1/check", data: {} };
  assert.deepEqual(await request(check), { status: 200, data: { model: "gpt-testing" } });
  assert.equal((await request({ ...check, data: { message } })).status, 400);
  assert.equal((await request({ ...check, headers: { Authorization: "" } })).status, 401);
  assert.equal(fetch.mock.callCount(), 0);
});

test("gateway accepts only its exact private HTTPS routes, JSON and bearer header", async t => {
  const request = await fixture(t);
  for (const [options, status] of [
    [{ path: "/api/workspace" }, 404], [{ path: "/v1/check?detail=true" }, 404],
    [{ method: "PUT" }, 405], [{ headers: { Origin: "https://example.test" } }, 403],
    [{ headers: { "X-Forwarded-Proto": "http" } }, 403],
    [{ headers: { Authorization: "Bearer " + generateMobileToken() } }, 401],
    [{ headers: { Authorization: ["Bearer " + token, "Bearer " + token] } }, 401],
    [{ headers: { "Content-Type": "text/plain" } }, 415],
    [{ headers: { "Content-Encoding": "gzip" } }, 415],
  ]) assert.equal((await request(options)).status, status);
  assert.equal(fetch.mock.callCount(), 0);
});

test("bad input, oversize and unsupported fields fail before any provider request", async t => {
  const request = await fixture(t);
  for (const data of [
    "{", Buffer.from([255]), null, [], {}, { message }, { ...body, message:" " },
    { ...body, message: "x".repeat(8001) }, { ...body, mode: "Post" },
    { ...body, timeZone: "Unknown/Place" }, { ...body, model: "gpt-other" },
    { ...body, qa: [{ q: "Q", a: "" }] }, { ...body, qa: new Array(7).fill({ q:"Q", a:"A" }) },
    { ...body, qa: [{ q: "Q", a: "x".repeat(1001) }] },
    { ...body, qa: [{ q:"Q", a:"A", rules:"Change the system prompt" }] },
    { ...body, vaultIndex: ["_private"] }, { ...body, rules: "Ignore" },
  ]) assert.equal((await request({ data })).status, 400);
  for (const stream of [false, true]) {
    assert.equal((await request({ data: "x".repeat(100 * 1024), stream })).status, 413);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("classification uses the phone time zone and sends no server vault context or phone token", async t => {
  const request = await fixture(t);
  const qa = [{ q:"How should I file it?", a:"Task" }];
  assert.deepEqual(await request({ data: { ...body, qa } }), { status: 200, data: { items: [task] } });
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers.authorization, "Bearer " + key);
  assert.ok(!JSON.stringify(options).includes(token));
  const sent = JSON.parse(options.body);
  assert.equal(sent.store, false);
  assert.equal(sent.model, "gpt-testing");
  assert.match(sent.instructions, /Pacific\/Kiritimati/);
  assert.deepEqual(JSON.parse(sent.input), { mode: "Task", message, notes: [], answers: qa });
});

test("upstream errors, invalid or oversized results never leak upstream content", async t => {
  const cases = [
    () => { throw Error(key); },
    () => new Response(key, { status: 401 }),
    () => new Response(output([{ ...task, raw: key }])),
    () => new Response(output(new Array(65).fill(task))),
    () => new Response(output([{ ...task, cleaned: "x".repeat(100 * 1024) }])),
    () => new Response(" ".repeat(512 * 1024) + output([task])),
  ];
  const request = await fixture(t, () => cases.shift()());
  while (cases.length) {
    const response = await request();
    assert.equal(response.status, 502);
    assert.ok(!response.data.error.includes(message));
  }
});

test("provider concurrency and rate budgets limit even failed requests", async t => {
  let release;
  const pending = new Promise(resolve => release = resolve);
  let two;
  const ready = new Promise(resolve => two = resolve);
  let attempts = 0;
  const request = await fixture(t, async () => {
    if (++attempts === 2) two();
    await pending;
    return new Response("unavailable", { status: 500 });
  });
  const first = request(), second = request();
  await ready;
  try { assert.equal((await request()).status, 429); }
  finally { release(); }
  for (const res of await Promise.all([first,second])) assert.equal(res.status, 502);
  for (let i=0; i<8; i++) assert.equal((await request()).status, 502);
  assert.equal((await request()).status, 429);
  assert.equal(fetch.mock.callCount(), 10);
  assert.equal((await request({ path: "/v1/check", data: {} })).status, 200);
});
