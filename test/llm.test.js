import { test, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classify, complete, modelStatus } from "../src/llm.js";
import { loadConfig } from "../src/config.js";
import { dateStamp } from "../src/vault.js";

const cfg = { model: "gpt-6.3-astra", maxLinks: 4 };
const key = "sk-test-placeholder";
const savedFetch = globalThis.fetch;
const environment = ["OPENAI_API_KEY", "OPENAI_MODEL", "SYNAPSE_MOCK"]
  .map(name => [name, process.env[name]]);
let requests;
beforeEach(() => {
  for (const [name] of environment) delete process.env[name];
  requests = [];
  globalThis.fetch = async (...args) => {
    requests.push(args);
    throw new Error("Unexpected network request");
  };
});
afterEach(() => {
  globalThis.fetch = savedFetch;
  for (const [name, value] of environment) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const message = "Dinner on 2027-01-03 at 8pm";
const item = {
  type: "event", confidence: 0.96, raw: message, title: "Dinner", cleaned: "Dinner",
  links: [], tags: [], question: null, task: null, topic: null,
  event: { date: "2027-01-03", time: "20:00", location: null, durationMin: null, attendees: [] },
};
const output = text => ({
  status: "completed",
  output: [
    { type: "reasoning", summary: [] },
    { type: "message", content: [{ type: "output_text", text }] },
  ],
});
function stub(data, status = 200) {
  process.env.OPENAI_API_KEY = key;
  globalThis.fetch = async (...args) => {
    requests.push(args);
    return new Response(JSON.stringify(data), { status });
  };
}

test("config loads a GPT model and respects shell precedence without returning the key", t => {
  const root = mkdtempSync(join(tmpdir(), "synapse-model-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(modelStatus(loadConfig(root)), { mode: "local", model: cfg.model });
  writeFileSync(join(root, ".env"), 'OPENAI_API_KEY="' + key + '"\nOPENAI_MODEL=gpt-6-luna\n');
  assert.deepEqual(modelStatus(loadConfig(root)), { mode: "openai", model: "gpt-6-luna" });
  process.env.OPENAI_MODEL = "gpt-6.2-sol";
  assert.equal(loadConfig(root).model, "gpt-6.2-sol");
  process.env.OPENAI_MODEL = key;
  assert.equal(loadConfig(root).model, cfg.model);
});

test("classification uses strict Responses JSON and only forwards names from the vault index", async () => {
  const vaultIndex = [{ name: "food", isHub: true, privateBody: "do not send" }];
  const qa = [{ q: "With whom?", a: "Solo" }];
  const result = { items: [item] };
  stub(output(JSON.stringify(result)));
  assert.deepEqual(await classify({ cfg, message, qa, vaultIndex, rules: "Use short titles" }), result);
  assert.equal(requests.length, 1);
  const [[url, options]] = requests;
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(options.method, "POST");
  assert.equal(options.headers.authorization, "Bearer " + key);
  assert.ok(options.signal instanceof AbortSignal);
  assert.ok(!options.body.includes(key));
  const body = JSON.parse(options.body);
  assert.equal(body.store, false);
  assert.equal(body.model, cfg.model);
  assert.match(body.instructions, /Use short titles/);
  assert.deepEqual(JSON.parse(body.input), { message, answers: qa, notes: [{ name: "food", isHub: true }] });
  assert.equal(body.text.format.type, "json_schema");
  assert.equal(body.text.format.strict, true);
  const schema = body.text.format.schema.properties.items.items;
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, Object.keys(schema.properties));
});

test("review receives complete plain text without a classification schema", async () => {
  stub(output("# Rules\n\n- A rule\n"));
  assert.equal(await complete({ cfg, system: "review", user: "rules" }), "# Rules\n\n- A rule\n");
  assert.equal(JSON.parse(requests[0][1].body).text, undefined);
});

test("HTTP errors, network errors, refusals and partial outputs never expose provider details or fall back", async () => {
  const cases = [
    [{ error: { message: key } }, 401, /rejected the key/],
    [{ error: { message: key } }, 429, /limit/],
    [{ status: "incomplete", output: output(key).output }, 200, /incomplete/],
    [{ status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: key }] }] }, 200, /declined/],
    [output("  "), 200, /empty/],
  ];
  for (const [body, status, pattern] of cases) {
    stub(body, status);
    await assert.rejects(classify({ cfg, message }), err => {
      assert.equal(err.message, err.publicMessage);
      assert.match(err.message, pattern);
      assert.ok(!err.message.includes(key));
      return true;
    });
  }
  globalThis.fetch = async () => { throw Error(key); };
  await assert.rejects(classify({ cfg, message }), /Could not reach OpenAI/);
});

test("reject malformed filings, nonverbatim text, impossible dates and invented invitees", async () => {
  const invalid = [
    "bad data", {}, { items: [] }, { items: [item, {}] },
    ...[
      { raw: "different words" }, { type: "unknown" }, { tags: ["ok", 1] }, { confidence: 1.2 },
      { tags: ["tag\nsecond line"] }, { title: "title\nsecond line" },
      { type: "task", task: { due: "2026-02-29", priority: "normal", bucket: null }, event: null },
      { event: { ...item.event, date: "2027-02-30" } },
      { event: { ...item.event, time: "23:65" } },
      { event: { ...item.event, attendees: ["unknown@example.org"] } },
    ].map(fields => ({ items: [{ ...item, ...fields }] })),
  ];
  for (const result of invalid) {
    stub(output(typeof result === "string" ? result : JSON.stringify(result)));
    await assert.rejects(classify({ cfg, message }), /invalid filing/);
  }
  const guest = { ...item, event: { ...item.event, attendees: ["sam@example.test"] } };
  stub(output(JSON.stringify({ items: [guest] })));
  await assert.rejects(classify({ cfg, message: message + " with bigsam@example.test" }), /invalid filing/);
  assert.equal((await classify({ cfg, message: message + " with sam@example.test" })).items[0].event.attendees.length, 1);
  stub(output(JSON.stringify({ items: [{ ...item, event: { ...item.event, time: null } }] })));
  assert.match((await classify({ cfg, message })).items[0].question, /date and time/);
});

test("missing key keeps filing local with no mock tags and no synthetic links", async () => {
  const result = await classify({
    cfg, message: "Plain thought\nThought: Keep [[Coffee Shop|coffee]] #Café #café\nRemember: wifi\nActually, this is a thought",
    vaultIndex: [{ name: "coffee-shop", isHub: true }],
  });
  const [plain, linked, note, correction] = result.items;
  assert.deepEqual(plain.links, []);
  assert.deepEqual(plain.tags, []);
  assert.deepEqual(linked.tags, ["café"]);
  assert.equal(linked.links[0].target, "coffee-shop");
  assert.equal(note.type, "note");
  assert.equal(note.cleaned, "wifi");
  assert.equal(correction.type, "correction");
  assert.equal(requests.length, 0);
});

test("mock overrides any credentials and recognizes commitments before appointments", async () => {
  process.env.OPENAI_API_KEY = key;
  process.env.SYNAPSE_MOCK = "1";
  assert.equal(modelStatus(cfg).mode, "mock");
  const result = await classify({
    cfg, message: "Must submit today\nTodo: Email Lea by 2027-01-03\nI have to workout tomorrow\nTask: Waiting on the supplier",
  });
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  assert.deepEqual(result.items[0].task, { due: dateStamp(), priority: "high", bucket: null });
  assert.equal(result.items[1].task.due, "2027-01-03");
  assert.equal(result.items[1].cleaned, "Email Lea");
  assert.equal(result.items[2].task.due, dateStamp(tomorrow));
  assert.equal(result.items[3].task.bucket, "waiting");
  assert.equal(requests.length, 0);
});

test("local questions bind to the right line and respect noon, midnight and 24-hour time", async () => {
  const capture = "Dinner tomorrow\nMaybe I should bake\nThought: call tomorrow at 3pm\nLunch Sunday at 12pm\nEvent: Demo today at 16:30";
  const { items } = await classify({ cfg, message: capture });
  assert.match(items[0].question, /time/i);
  assert.match(items[1].question, /task/i);
  assert.equal(items[2].type, "thought");
  assert.equal(items[3].event.time, "12:00");
  assert.equal(items[4].event.time, "16:30");
  assert.equal(items[4].title, "Demo");
  const qa = [{ q: items[0].question, a: "12:15am" }, { q: items[1].question, a: "task" }];
  const answered = await classify({ cfg, message: capture, qa });
  assert.equal(answered.items[0].event.time, "00:15");
  assert.equal(answered.items[0].title, "Dinner");
  assert.equal(answered.items[1].type, "task");
  assert.equal(answered.items[2].type, "thought");
  assert.equal(requests.length, 0);
});

test("local mode asks for invalid or missing parts of an event", async () => {
  for (const capture of ["Event: Tea 2027-02-29 1pm", "Dinner 8pm", "Meeting today 24:80", "Lunch Tuesday 13pm", "Lunch today 13:05pm", "Event: tomorrow 5pm"]) {
    const { items } = await classify({ cfg, message: capture });
    assert.ok(items[0].question, capture);
  }
});

test("local mode respects explicit durations and time ranges", async () => {
  const { items } = await classify({
    cfg, message: "Event: Launch today at 9am for 90 min\nEvent: Flight today 8pm - 10pm\nEvent: Visit Monday from 14:30 to 15:00",
  });
  assert.deepEqual(items.map(item => [item.title, item.event.durationMin]), [
    ["Launch", 90], ["Flight", 120], ["Visit", 30],
  ]);
});

test("calendar drafts keep the selected ISO date out of event titles and preserve raw input", async () => {
  const lines = [
    "2026-12-30 Coffee with Maya at 10AM",
    "2026-12-30 10:00 Coffee with Maya",
    "2026-12-30 from 10:00 to 10:45 Coffee with Maya",
    "2026-12-30 Coffee with Maya at 10AM for 30 min",
    "2026-12-30 Coffee with Maya",
  ];
  const draft = { cfg, message: lines.join("\n"), mode: "Event" };
  const initial = await classify(draft);
  const q = initial.items.at(-1).question;
  assert.match(q, /time/i);
  const { items } = await classify({ ...draft, qa: [{ q, a: "10AM" }] });
  assert.deepEqual(items.map(item => item.raw), lines);
  assert.deepEqual(items.map(item => item.event.durationMin), [null, null, 45, 30, null]);
  for (const item of items) {
    assert.equal(item.title, "Coffee with Maya");
    assert.equal(item.cleaned, item.title);
    assert.equal(item.event.date, "2026-12-30");
    assert.equal(item.event.time, "10:00");
  }
  const incomplete = await classify({ cfg, mode: "Event", message: "2026-12-30 at 10AM" });
  assert.match(incomplete.items[0].question, /called/i);
});

test("empty local tasks prompt for a description while preserving the original due date", async () => {
  for (const capture of ["Task:", "Todo: tomorrow"]) {
    const { items } = await classify({ cfg, message: capture });
    assert.ok(items[0].question);
    const qa = [{ q: items[0].question, a: "Review plans" }];
    const answer = (await classify({ cfg, message: capture, qa })).items[0];
    assert.equal(answer.type, "task");
    assert.equal(answer.cleaned, "Review plans");
    assert.equal(Boolean(answer.task.due), capture.endsWith("tomorrow"));
  }
});

test("manual modes override inference without adding prefixes to captures or questions", async () => {
  const capture = "  Dinner tomorrow at 8pm  ";
  for (const mode of ["Thought", "Task", "Note", "Event"]) {
    const { items: [result] } = await classify({ cfg, mode, message: capture });
    assert.equal(result.type, mode.toLowerCase());
    assert.equal(result.raw, capture);
    assert.ok(!result.cleaned.startsWith(mode + ":"));
  }
  const opts = { cfg, message: "Prep tomorrow\nLaunch tomorrow", mode: "Event" };
  const { items } = await classify(opts);
  const qa = items.map(({ question }, i) => {
    assert.ok(!question.includes("Event:"));
    return { q: question, a: i ? "3pm" : "9am" };
  });
  const result = await classify({ ...opts, qa });
  assert.deepEqual(result.items.map(it => it.raw), opts.message.split("\n"));
  assert.deepEqual(result.items.map(it => it.event.time), ["09:00", "15:00"]);
  await assert.rejects(classify({ cfg, message, mode: "ignore" }), /capture mode/);
  assert.equal(requests.length, 0);
});

test("GPT receives the selected mode separately and cannot override it or invent a prefix", async () => {
  stub(output(JSON.stringify({ items: [item] })));
  const result = await classify({ cfg, mode: "Event", message });
  assert.equal(result.items[0].raw, message);
  const input = JSON.parse(JSON.parse(requests[0][1].body).input);
  assert.equal(input.message, message);
  assert.equal(input.mode, "Event");
  await assert.rejects(classify({ cfg, mode: "Thought", message }), /invalid filing/);
  stub(output(JSON.stringify({ items: [{ ...item, raw: "Event: " + message }] })));
  await assert.rejects(classify({ cfg, mode: "Event", message }), /invalid filing/);
});
