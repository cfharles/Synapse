import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";
import { Vault, dateStamp, timeStamp } from "../src/vault.js";
import { addTask, completeTask, editTask } from "../src/tasks.js";
import { agendaData, eventRange, getCalendar, GoogleCalendar, LocalCalendar } from "../src/gcal.js";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-calendar-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  fs.cpSync(new URL("../vault-template/", import.meta.url), root, { recursive: true });
  const vault = new Vault(root);
  const cfg = { repoRoot: root, model: "gpt-test" };
  delete process.env.SYNAPSE_MOCK;
  delete process.env.OPENAI_API_KEY;
  process.env.GOOGLE_CLIENT_ID = "test";
  process.env.GOOGLE_CLIENT_SECRET = "test";
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected network access"); });
  return { cfg, vault };
}

function date(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return dateStamp(d);
}

test("unconfigured credentials, local and mock modes never use Google", async (t) => {
  const { cfg, vault } = fixture(t);
  process.env.OPENAI_API_KEY = "sk-test";
  assert.equal(getCalendar(cfg, vault).source, "local");
  fs.writeFileSync(vault.p("token-gcal.json"), "{}");
  assert.equal(getCalendar(cfg, vault).source, "google");
  delete process.env.OPENAI_API_KEY;
  assert.equal((await agendaData(cfg, vault)).source, "local");
  process.env.SYNAPSE_MOCK = "1";
  process.env.OPENAI_API_KEY = "sk-test";
  assert.equal((await agendaData(cfg, vault)).source, "mock");
  assert.equal(fetch.mock.callCount(), 0);
});

for (const source of ["local", "mock"]) {
  test(`${source} agenda sorts full local days and tracks current deadlines`, async (t) => {
    const { cfg, vault } = fixture(t);
    if (source === "mock") process.env.SYNAPSE_MOCK = "1";
    const calendar = getCalendar(cfg, vault);
    const entry = { title: "Coffee — with Léa", date: date(0), time: "07:30", durationMin: 45, location: "Café" };
    await calendar.create({ ...entry, date: date(7) });
    await calendar.create({ ...entry, date: date(-1) });
    await calendar.create({ ...entry, date: date(6) });
    await calendar.create(entry);
    addTask(vault, { cleaned: "Buy film", due: date(0) });
    const data = await agendaData(cfg, vault);
    assert.equal(data.source, source);
    assert.deepEqual(data.events, [
      { title: "Due: Buy film", date: date(0), time: null, durationMin: null, location: null },
      entry, { ...entry, date: date(6) },
    ]);
    editTask(vault, "Buy film", { due: date(1) });
    assert.equal((await calendar.agenda(1)).length, 1);
    completeTask(vault, "Buy film");
    assert.equal((await calendar.events()).length, 2);
    const { start, end } = eventRange(entry);
    assert.deepEqual(await calendar.conflicts(start, end), [entry.title]);
    assert.deepEqual(await calendar.conflicts(end, new Date(+end + 60_000)), []);
  });
}

test("existing mirror rows stay readable even with a malformed neighbor", async (t) => {
  const { vault, cfg } = fixture(t);
  vault.appendCalendarMirror(`- ${date(0)} 99:00 — Broken`);
  vault.appendCalendarMirror(`- ${date(0)} 14:25 — Appointment`);
  vault.appendCalendarMirror(`- ${date(0)} (all day) — Holiday`);
  assert.deepEqual((await agendaData(cfg, vault)).events.map((e) => e.title), ["Holiday", "Appointment"]);
});

test("calendar dates reject normalization and all-day bookings span DST correctly", async (t) => {
  const previous = process.env.TZ;
  process.env.TZ = "America/New_York";
  t.after(() => { if (previous) process.env.TZ = previous; else delete process.env.TZ; });
  assert.throws(() => eventRange({ date: "2026-02-29", time: "15:00" }), RangeError);
  assert.throws(() => eventRange({ date: "2026-03-08", time: "02:30" }), RangeError);
  assert.throws(() => eventRange({ date: "2026-05-01", time: "24:00" }), RangeError);
  const calendar = new GoogleCalendar({ repoRoot: "/unused" });
  calendar.api = async (_method, _url, body) => {
    assert.equal(body.end.date, "2026-11-02");
    return {};
  };
  const { start, end } = await calendar.create({ title: "Autumn", date: "2026-11-01", time: null });
  assert.equal(end - start, 25 * 60 * 60_000);
});

test("Google agenda includes local events, pages, all-day dates and local time conversions", async (t) => {
  const { cfg, vault } = fixture(t);
  const calendar = new GoogleCalendar(cfg, vault);
  const local = new LocalCalendar(vault);
  await local.create({ title: "Yoga", date: date(0), time: "09:00" });
  vault.appendCalendarMirror(`- ${date(0)} 14:00 — Previously synced meeting`);
  const start = new Date(`${date(0)}T18:35:00`);
  const end = new Date(+start + 90 * 60_000);
  calendar.api = async (method, url) => {
    assert.equal(method, "GET");
    const params = new URL(url, "https://example.test/").searchParams;
    assert.equal(timeStamp(new Date(params.get("timeMin"))), `${date(0)} 00:00`);
    assert.equal(timeStamp(new Date(params.get("timeMax"))), `${date(7)} 00:00`);
    if (params.get("pageToken")) return { items: [
      { start: { date: date(0) }, summary: "Holiday" },
      { start: { date: date(0) }, summary: "Canceled", status: "cancelled" },
    ] };
    return { items: [{
      start: { dateTime: start.toISOString() }, end: { dateTime: end.toISOString() },
      summary: "Movie", location: "Theater",
    }], nextPageToken: "page2" };
  };
  const events = await calendar.events();
  assert.deepEqual(events.map((e) => e.title), ["Holiday", "Yoga", "Movie"]);
  assert.deepEqual(events[2], {
    title: "Movie", date: date(0), time: "18:35", durationMin: 90, location: "Theater",
  });
});

test("an expired Google session falls back to local data without leaking error text", async (t) => {
  const { cfg, vault } = fixture(t);
  process.env.OPENAI_API_KEY = "sk-test";
  fs.writeFileSync(vault.p("token-gcal.json"), '{"refresh_token":"test"}');
  vault.appendCalendarMirror(`- ${date(0)} 14:00 — Workshop`);
  fetch.mock.mockImplementation(async () => new Response("sensitive error", { status: 401 }));
  const result = await agendaData(cfg, vault);
  assert.equal(result.source, "error");
  assert.equal(result.events[0].title, "Workshop");
  assert.doesNotMatch(result.error, /sensitive/);
});

test("overnight and multi-day events appear on each calendar day they overlap", async (t) => {
  const { cfg, vault } = fixture(t);
  const local = new LocalCalendar(vault);
  await local.create({ title: "Night train", date: date(-1), time: "23:45", durationMin: 45 });
  const calendar = new GoogleCalendar(cfg, vault);
  calendar.api = async () => ({ items: [
    { summary: "Travel", start: { date: date(-1) }, end: { date: date(2) } },
  ] });
  const days = await calendar.events();
  assert.deepEqual(days.map(({ title, date, time, durationMin }) => [title, date, time, durationMin]), [
    ["Travel", date(0), null, null],
    ["Night train", date(0), "00:00", 30],
    ["Travel", date(1), null, null],
  ]);
});

test("malformed token files and failed refreshes keep sensitive responses private", async (t) => {
  const { cfg, vault } = fixture(t);
  const calendar = new GoogleCalendar(cfg, vault);
  fs.writeFileSync(vault.p("token-gcal.json"), "{sensitive token}");
  assert.throws(() => calendar.loadToken(), (error) => !error.message.includes("sensitive"));
  fs.writeFileSync(vault.p("token-gcal.json"), '{"refresh_token":"test"}');
  fetch.mock.mockImplementation(async () => new Response("sensitive", { status: 401 }));
  await assert.rejects(() => calendar.accessToken(), (error) => !error.message.includes("sensitive"));
  assert.equal(fetch.mock.calls[0].arguments[1].redirect, "error");
});

test("OAuth accepts only this loopback callback and refreshes the saved token offline", async (t) => {
  const { cfg, vault } = fixture(t);
  const calendar = new GoogleCalendar(cfg, vault);
  let handler;
  const server = new EventEmitter();
  server.address = () => ({ port: 8060 });
  server.listen = (port, host, ready) => {
    assert.equal(port, 0);
    assert.equal(host, "127.0.0.1");
    ready();
  };
  server.close = () => { server.emit("close"); };
  t.mock.method(http, "createServer", cb => { handler = cb; return server; });
  const logs = [];
  t.mock.method(console, "log", message => logs.push(message));
  const calls = [];
  fetch.mock.mockImplementation(async (_url, { body }) => {
    calls.push(Object.fromEntries(body));
    return Response.json(calls.length === 1
      ? { access_token: "expired", refresh_token: "refresh", expires_in: 0 }
      : { access_token: "next", expires_in: 3600 });
  });
  const pending = calendar.authFlow();
  const auth = new URL(logs[0].split("\n")[2]);
  assert.equal(auth.searchParams.get("redirect_uri"), "http://127.0.0.1:8060");
  assert.ok(auth.searchParams.get("code_challenge"));
  const res = {
    writeHead(status) { this.status = status; return this; },
    end() {},
  };
  handler({ url: "/?code=wrong&state=wrong" }, res);
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
  handler({ url: "/?code=ok&state=" + auth.searchParams.get("state") }, res);
  await pending;
  assert.equal(calls[0].code, "ok");
  assert.ok(calls[0].code_verifier);
  assert.equal(await calendar.accessToken(), "next");
  assert.equal(calls[1].refresh_token, "refresh");
  assert.equal(calendar.loadToken().refresh_token, "refresh");
  assert.equal(fs.statSync(vault.p("token-gcal.json")).mode & 0o777, 0o600);
});
