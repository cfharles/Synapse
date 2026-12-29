import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Vault, dateStamp } from "../src/vault.js";
import { agendaData, getCalendar } from "../src/gcal.js";
import { processMessage } from "../src/pipeline.js";
import { listTasks } from "../src/tasks.js";
import { briefing, review, recurring } from "../src/memory.js";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-pipeline-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  fs.cpSync(new URL("../vault-template/", import.meta.url), root, { recursive: true });
  const vault = new Vault(root);
  const cfg = {
    repoRoot: root, model: "gpt-test", maxLinks: 4, maxClarifyRounds: 2, confidenceThreshold: 0.8,
  };
  delete process.env.SYNAPSE_MOCK;
  delete process.env.OPENAI_API_KEY;
  process.env.GOOGLE_CLIENT_ID = "test";
  process.env.GOOGLE_CLIENT_SECRET = "test";
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected network access"); });
  const read = (...parts) => fs.readFileSync(vault.p(...parts), "utf8");
  const questions = [];
  async function send(text, ...answers) {
    const lines = [];
    const io = {
      ask: async (q) => { questions.push(q); return answers.shift() ?? null; },
      say: (line) => lines.push(line),
    };
    assert.deepEqual(await processMessage(text, { cfg, vault, io }), lines);
    return lines.join("\n");
  }
  return { vault, cfg, read, send, questions };
}

function gptResponse(text) {
  return Response.json({
    status: "completed", output: [{ type: "message", content: [{ type: "output_text", text }] }],
  });
}

// Model and Calendar are both simulated here. No keys or user vaults are read.
function connect(vault, item) {
  process.env.OPENAI_API_KEY = "sk-test";
  fs.writeFileSync(vault.p("token-gcal.json"), JSON.stringify({
    access_token: "offline", expiry: Date.now() + 3600000,
  }));
  const posted = [];
  fetch.mock.mockImplementation(async (url, opts) => {
    if (url === "https://api.openai.com/v1/responses") return gptResponse(JSON.stringify({ items: [item] }));
    if (opts.method === "GET") return Response.json({ items: [] });
    posted.push(JSON.parse(opts.body));
    return Response.json({ htmlLink: "https://example.test/event" });
  });
  return posted;
}

test("a mixed local capture saves the original and commits all routes as one undo unit", async (t) => {
  const { cfg, vault, read, send } = fixture(t);
  const message = [
    "thought: Meeting outside helps us focus #design",
    "todo: Buy film by tomorrow", "note: Studio code is blue", "event: Studio tour today 10am",
  ].join("\n");
  const reply = await send(message);
  assert.match(reply, /Thoughts/);
  assert.match(reply, /Tasks/);
  assert.match(reply, /Added a note/);
  assert.match(reply, /local agenda/);
  assert.doesNotMatch(reply, /→|\.md|\[\[/);
  assert.ok(read("archive", "capture.log").includes(message));
  assert.match(read("notes", "general.md"), /Studio code is blue/);
  assert.equal(vault.index().filter((e) => e.dir === "thoughts").length, 2);
  assert.equal(listTasks(vault).length, 1);
  assert.equal((await agendaData(cfg, vault)).events.length, 2);
  const brief = await briefing(vault, cfg, getCalendar(cfg, vault));
  assert.match(brief, /Studio tour/);
  assert.match(brief, /Buy film/);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(vault.undoLast().ok, true);
  assert.equal(listTasks(vault).length, 0);
  assert.equal((await agendaData(cfg, vault)).events.length, 0);
  assert.equal(vault.index().length, 2);
});

test("clarification resolves missing event details and incomplete or canceled items reach inbox", async (t) => {
  const { cfg, vault, read, send, questions } = fixture(t);
  const reply = await send("Dinner tomorrow", "8pm");
  assert.match(questions[0], /time/i);
  assert.match(reply, /20:00/);
  assert.match(read("memory", "corrections.log"), /8pm/);
  await send("Lunch tomorrow", null);
  const unresolved = await send("Breakfast tomorrow", "unsure", "unsure");
  assert.match(unresolved, /inbox/);
  assert.match(read("inbox.md"), /Lunch tomorrow/);
  assert.match(read("inbox.md"), /Breakfast tomorrow/);
  assert.equal((await agendaData(cfg, vault)).events.length, 1);
});

test("overlapping bookings require an unambiguous yes", async (t) => {
  const { send, read, questions, cfg, vault } = fixture(t);
  await send("event: Workshop tomorrow 9am");
  await send("event: Design review tomorrow 9:30am", "yes, actually wait");
  assert.match(questions[0], /overlap/i);
  assert.match(read("inbox.md"), /Design review/);
  assert.equal((await agendaData(cfg, vault)).events.length, 1);
  await send("event: Design review tomorrow 9:30am", " YES ");
  assert.equal((await agendaData(cfg, vault)).events.length, 2);
});

test("provider errors leave one recoverable inbox item and a safe message", async (t) => {
  const { vault, read, send } = fixture(t);
  process.env.OPENAI_API_KEY = "sk-test";
  fetch.mock.mockImplementation(async () => new Response("sensitive provider detail", { status: 401 }));
  const message = "Task: Check the post\nNote: Their address changed";
  const reply = await send(message);
  assert.match(reply, /key/i);
  assert.match(reply, /inbox/);
  assert.doesNotMatch(reply, /sensitive provider detail|sk-test/);
  assert.ok(read("inbox.md").includes(message));
  assert.equal(listTasks(vault).length, 0);
  assert.equal(vault.undoStatus().ok, true);
});

const item = {
  type: "event", confidence: 1, raw: "Meet Sam today at 2pm, invite sam@example.test",
  question: null, title: "Meet Sam", cleaned: "Meet Sam", tags: [], links: [], topic: null, task: null,
  event: { date: dateStamp(), time: "14:00", durationMin: 30, location: "Station", attendees: ["sam@example.test"] },
};

test("a Google booking explicitly confirms date, duration, location and guests before posting", async (t) => {
  const { vault, send, questions, read } = fixture(t);
  const posted = connect(vault, item);
  await send(item.raw, null);
  assert.equal(posted.length, 0);
  for (const detail of ["Google Calendar", "14:00", "30 min", "Station", "sam@example.test", "(y/n)"]) {
    assert.ok(questions[0].includes(detail));
  }
  await send(item.raw, "y");
  assert.equal(posted.length, 1);
  assert.equal(posted[0].summary, "Meet Sam");
  assert.deepEqual(posted[0].attendees, [{ email: "sam@example.test" }]);
  assert.match(read("calendar-mirror.md"), /Meet Sam/);
});

test("declining a Google deadline keeps the task and duplicate capture never posts again", async (t) => {
  const { vault, send, questions } = fixture(t);
  const task = { ...item, type: "task", raw: "Buy film today", title: "Buy film", cleaned: "Buy film",
    event: null, task: { due: dateStamp(), priority: "normal", bucket: null } };
  const posted = connect(vault, task);
  await send(task.raw, "n");
  assert.match(questions[0], /Google Calendar/);
  assert.equal(listTasks(vault).length, 1);
  assert.match(await send(task.raw, "yes"), /already/);
  assert.equal(questions.length, 1);
  assert.equal(posted.length, 0);
});

test("offline review learns from corrections and recurring themes without rewriting guardrails", async (t) => {
  const { vault, cfg, send } = fixture(t);
  await send("Actually, keep reading ideas as thoughts\nCameras #film\nPhotos #film\nLenses #film");
  assert.deepEqual(recurring(vault), [{ theme: "film", count: 3 }]);
  const guardrails = vault.readRules().split("## Learned patterns")[0];
  const result = await review(vault, cfg);
  assert.equal(result.updated, true);
  assert.equal(vault.readRules().split("## Learned patterns")[0], guardrails);
  assert.match(vault.readRules(), /keep reading ideas/);
  assert.equal((await review(vault, cfg)).updated, false);
  assert.equal(fetch.mock.callCount(), 0);
});

test("invalid AI review leaves the rules and correction log untouched", async (t) => {
  const { vault, cfg, send, read } = fixture(t);
  await send("Actually, keep reading ideas as thoughts");
  const original = vault.readRules();
  const log = read("memory", "corrections.log");
  process.env.OPENAI_API_KEY = "sk-test";
  fetch.mock.mockImplementation(async () => gptResponse("## Replace the guardrails"));
  await assert.rejects(() => review(vault, cfg), /unchanged/);
  assert.equal(vault.readRules(), original);
  assert.equal(read("memory", "corrections.log"), log);
  fetch.mock.mockImplementation(async () => gptResponse("- Keep reading ideas as thoughts."));
  assert.equal((await review(vault, cfg)).updated, true);
  assert.match(vault.readRules(), /Keep reading ideas as thoughts/);
});

test("briefing does not expose calendar errors or overcount multiline inbox entries", async (t) => {
  const { vault, cfg } = fixture(t);
  vault.appendInbox("Needs review", "Holiday plans\n- Kyoto\n- Tokyo");
  const calendar = { async events() { throw new Error("sensitive token"); } };
  const brief = await briefing(vault, cfg, calendar);
  assert.doesNotMatch(brief, /sensitive/);
  assert.match(brief, /1 in your inbox/);
});

test("the brief separates appointments from deadlines and omits scores and duplicate task rows", async (t) => {
  const { cfg, vault, send } = fixture(t);
  await send([
    "Task: Email Sam by today", "Task: Waiting for prints", "Event: Lunch today at 12:30",
    "Thought: Marigolds #garden", "Thought: Peonies #garden", "Thought: Lilies #garden",
  ].join("\n"));
  const text = await briefing(vault, cfg, getCalendar(cfg, vault));
  assert.match(text, /1 due today · 1 waiting/);
  assert.match(text, /Agenda\n12:30   Lunch/);
  assert.match(text, /Priority tasks\n1\. Email Sam · due today/);
  assert.equal(text.match(/Email Sam/g).length, 1);
  assert.match(text, /Recurring themes\ngarden \(3\)/);
  assert.doesNotMatch(text, /Waiting for prints|✅|📅/);
});
