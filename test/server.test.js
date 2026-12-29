import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../src/server.js";
import { Vault, dateStamp } from "../src/vault.js";

async function app(t) {
  // Skip loadConfig entirely. Only synthetic credentials and a private copy
  // of the template enter this test server, even on a configured workstation.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-http-"));
  fs.cpSync(new URL("../vault-template/", import.meta.url), root, { recursive: true });
  const vault = new Vault(root);
  process.env.SYNAPSE_MOCK = "1";
  process.env.OPENAI_API_KEY = "sk-test-never-visible";
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected external request"); });
  const server = createServer({
    repoRoot: fileURLToPath(new URL("../", import.meta.url)), vaultPath: root,
    model: "gpt-test", maxLinks: 4, maxClarifyRounds: 2, confidenceThreshold: 0.8,
  }, vault);
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { force: true, recursive: true });
    assert.equal(fetch.mock.callCount(), 0);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const request = (route, { method = "GET", headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = http.request({
      hostname: "127.0.0.1", port, path: route, method, headers, agent: false,
    }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { text += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on("error", reject);
    req.setTimeout(8000, () => req.destroy(new Error("Timed out waiting for Synapse")));
    req.end(body);
  });
  async function api(route, data, status = 200) {
    const options = data === undefined ? {} : {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data),
    };
    const response = await request("/api/" + route, options);
    assert.equal(response.status, status, route + " " + response.text);
    assert.doesNotMatch(response.text, /sk-test-never-visible/);
    return JSON.parse(response.text);
  }
  return { request, api, vault };
}

test("HTTP serves local assets and rejects foreign origins, invalid requests and private file paths", async (t) => {
  const { api, request } = await app(t);
  const page = await request("/");
  assert.equal(page.status, 200);
  assert.match(page.text, /Synapse/);
  assert.match(page.headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.equal(page.headers["cache-control"], "no-store");
  assert.match((await request("/app.js")).headers["content-type"], /javascript/);
  for (const route of ["/.env", "/token-gcal.json", "/src/config.js", "/vault-template/tasks.md"]) {
    assert.equal((await request(route)).status, 404);
  }
  for (const headers of [{ host: "invalid.test" }, { origin: "https://invalid.test" }]) {
    assert.equal((await request("/api/workspace", { headers })).status, 403);
  }
  assert.equal((await request("/api/message", { method: "PUT" })).status, 405);
  assert.equal((await request("/api/message", { method: "POST", body: "{}" })).status, 415);
  assert.equal((await request("/api/message", {
    method: "POST", headers: { "content-type": "application/json" }, body: "{invalid",
  })).status, 400);
  await api("message", { text: " " }, 400);
  await api("message", { text: "A capture", mode: "invalid" }, 400);
  await api("message", { text: "x".repeat(132000) }, 413);
  const workspace = await api("workspace");
  assert.equal(workspace.ai.mode, "mock");
  assert.equal(workspace.undo.ok, false);
});

test("capture refreshes the library, graph, tasks, calendar and daily brief together", async (t) => {
  const { api } = await app(t);
  const text = [
    "Thought: Keeping a journal [[example-hub]] #habits", "Note: Café is open",
    "Task: Pack a sketchbook by tomorrow", "Event: Gallery visit today at 2pm",
  ].join("\n");
  const capture = await api("message", { text });
  assert.equal(capture.done, true);
  assert.equal(capture.confirmations.length, 4);
  const workspace = await api("workspace");
  const thought = workspace.entries.find(entry => entry.tags.includes("habits"));
  assert.ok(thought);
  assert.ok(thought.raw.includes("Keeping a journal"));
  assert.deepEqual(thought.links, ["example-hub"]);
  assert.ok(workspace.entries.some(entry => entry.cleaned.includes("Café is open")));
  assert.ok(workspace.graph.edges.some(edge => [edge.source, edge.target].includes(thought.name)));
  assert.deepEqual(await api("graph"), workspace.graph);
  assert.equal((await api("thoughts")).length, 2);
  assert.deepEqual(await api("tasks"), workspace.tasks);
  assert.equal(workspace.tasks.length, 1);
  const { source, events } = await api("agenda");
  assert.equal(source, "mock");
  assert.equal(events.length, 2);
  assert.equal(events[0].time, "14:00");
  assert.equal(events[1].time, null);
  const { text: brief } = await api("brief");
  assert.match(brief, /Gallery visit/);
  assert.match(brief, /Pack a sketchbook/);
  assert.equal((await api("undo", { id: workspace.undo.id })).ok, true);
  assert.equal((await api("workspace")).tasks.length, 0);
  assert.deepEqual((await api("agenda")).events, []);
});

test("questions survive a refresh, reject stale replies and protect edits made while waiting", async (t) => {
  const { api, vault } = await app(t);
  const text = "Event: Dinner";
  const first = await api("message", { text });
  assert.match(first.question, /date/i);
  const { pending } = await api("workspace");
  assert.equal(pending.text, text);
  assert.equal(pending.id, first.id);
  assert.equal(pending.question, first.question);
  await api("message", { text: "Other message" }, 409);
  await api("task", { text: "Other task" }, 409);
  fs.writeFileSync(vault.p("notes", "manual.md"), "# Outside edit\n");
  const second = await api("answer", { id: first.id, answer: "tomorrow" });
  assert.match(second.question, /time/i);
  assert.notEqual(first.id, second.id);
  await api("answer", { id: first.id, answer: "7am" }, 409);
  assert.equal((await api("workspace")).pending.id, second.id);
  const result = await api("answer", { id: second.id, answer: "7pm" });
  assert.equal(result.done, true);
  await api("answer", { id: second.id, answer: "7am" }, 409);
  const workspace = await api("workspace");
  assert.equal(workspace.pending, null);
  assert.equal((await api("agenda")).events[0].time, "19:00");
  assert.equal((await api("undo", { id: workspace.undo.id })).ok, true);
  assert.equal(fs.readFileSync(vault.p("notes", "manual.md"), "utf8"), "# Outside edit\n");
});

test("cancel parks the original message and resolving the inbox item is undoable", async (t) => {
  const { api } = await app(t);
  const text = "Maybe I should plant a garden";
  const question = await api("message", { text });
  const result = await api("answer", { id: question.id, answer: null });
  assert.equal(result.done, true);
  const { inbox, pending } = await api("workspace");
  assert.equal(pending, null);
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].text, text);
  const id = inbox[0].id;
  assert.equal((await api("inbox/resolve", { id })).ok, true);
  await api("inbox/resolve", { id }, 409);
  const after = await api("workspace");
  assert.equal(after.inbox.length, 0);
  assert.equal((await api("undo", { id: after.undo.id })).ok, true);
  assert.deepEqual((await api("workspace")).inbox, inbox);
});

test("task create, edit, complete, restore and undo keep metadata and reject stale edits", async (t) => {
  const { api } = await app(t);
  const original = "Print tickets";
  const text = "Print train tickets";
  await api("task", { text: original, due: "2026-02-31" }, 400);
  await api("task", { text: original, priority: "low" });
  const start = await api("workspace");
  await api("task", { text: original }, 409);
  await api("task/edit", { original, text, priority: "high", due: dateStamp() });
  await api("task/edit", { original, text: "Stale edit" }, 409);
  assert.equal((await api("undo", { id: start.undo.id })).ok, false);
  assert.equal((await api("agenda")).events.length, 1);
  await api("task/done", { text });
  await api("task/done", { text }, 409);
  const archived = await api("workspace");
  assert.equal(archived.tasks.length, 0);
  assert.equal(archived.completed.length, 1);
  assert.equal((await api("agenda")).events.length, 0);
  await api("task/restore", { id: archived.completed[0].id });
  const restored = await api("workspace");
  assert.equal(restored.tasks[0].priority, "high");
  assert.equal(restored.tasks[0].due, dateStamp());
  assert.equal(restored.tasks[0].text, text);
  assert.equal((await api("undo", { id: restored.undo.id })).ok, true);
  assert.equal((await api("workspace")).completed.length, 1);
});

test("choosing a capture type preserves the original and keeps that type after answering", async (t) => {
  const { api, vault } = await app(t);
  const text = "Dinner tomorrow at 8pm";
  await api("message", { text, mode: "Thought" });
  const workspace = await api("workspace");
  assert.ok(workspace.entries.some(entry => entry.type === "thought" && entry.raw === text));
  assert.equal((await api("agenda")).events.length, 0);
  const question = await api("message", { text: "Studio tour", mode: "Event" });
  assert.match(question.question, /date/i);
  assert.doesNotMatch(question.question, /Event:/);
  await api("answer", { id: question.id, answer: "Tomorrow at 11am" });
  assert.equal((await api("agenda")).events[0].title, "Studio tour");
  const log = fs.readFileSync(vault.p("archive", "capture.log"), "utf8");
  assert.ok(log.includes("\n" + text + "\n"));
  assert.ok(log.includes("\nStudio tour\n"));
  assert.doesNotMatch(log, /Thought:|Event:/);
});
