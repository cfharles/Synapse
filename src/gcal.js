// Local, Google and test calendars share a local-time agenda. All-day dates
// stay date strings, including on days with 23 or 25 hours.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { modelStatus } from "./llm.js";
import { parseTasks } from "./tasks.js";
import { dateStamp, timeStamp } from "./vault.js";

const SCOPE = "https://www.googleapis.com/auth/calendar.events";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3";
const TOKEN_FILE = "token-gcal.json";

export function getCalendar(cfg, vault) {
  const { mode } = modelStatus(cfg);
  if (mode === "mock") return new MockCalendar(vault);
  if (mode === "openai" && process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET &&
      cfg.repoRoot && fs.existsSync(path.join(cfg.repoRoot, TOKEN_FILE))) {
    return new GoogleCalendar(cfg, vault);
  }
  return new LocalCalendar(vault);
}

export async function agendaData(cfg, vault, days = 7, calendar = getCalendar(cfg, vault)) {
  try {
    return { source: calendar.source, events: await calendar.events(days) };
  } catch {
    // When Google cannot be reached, local appointments and deadlines still matter.
    const local = calendar.source === "google"
      ? await new LocalCalendar(vault).events(days).catch(() => []) : [];
    return {
      source: "error", events: local,
      error: calendar.source === "google"
        ? "Google Calendar is unavailable. Showing your local agenda and saved bookings."
        : "Could not read the calendar in your vault.",
    };
  }
}

function dayRange(days) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(start.getDate() + days);
  return { start, end };
}

export function eventRange({ date, time, durationMin = 60 }) {
  const start = new Date(`${date}T${time ?? "00:00"}:00`);
  // JS normalizes invalid dates and times (including skipped DST hours).
  if (timeStamp(start) !== `${date} ${time ?? "00:00"}` || !Number.isFinite(+start)) {
    throw new RangeError("Choose a valid local date and time.");
  }
  const end = new Date(start);
  if (time == null) end.setDate(start.getDate() + 1);
  else {
    if (!Number.isInteger(durationMin) || durationMin <= 0) throw new RangeError("Invalid duration.");
    end.setTime(+start + durationMin * 60_000);
    if (!Number.isFinite(+end)) throw new RangeError("Invalid duration.");
  }
  return { start, end };
}

function oneLine(value) {
  return String(value).replace(/[\r\n]+/g, " ").trim();
}

// The first line is compatible with older calendar-mirror.md files.
// Details live under each entry so the document is also readable in Obsidian.
function saveMirror(vault, { date, time, title, durationMin, location }, source) {
  const lines = [
    `- ${date} ${time || "(all day)"} — ${oneLine(title)}`,
    `  - Calendar: ${source}`,
  ];
  if (time) lines.push(`  - Duration: ${durationMin ?? 60} min`);
  if (location) lines.push(`  - Location: ${oneLine(location)}`);
  vault.appendCalendarMirror(lines.join("\n"));
}

function readMirror(vault, localOnly = false) {
  const file = vault.p("calendar-mirror.md");
  if (!fs.existsSync(file)) return [];
  const events = [];
  for (const entry of fs.readFileSync(file, "utf8").split(/^- /m)) {
    const match = entry.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}|\(all day\)) — (.+)/);
    if (!match || (localOnly && !/^  - Calendar: local\s*$/m.test(entry))) continue;
    const [, date, clock, title] = match;
    const time = clock === "(all day)" ? null : clock;
    const durationMin = time ? Number(entry.match(/^  - Duration: (\d+) min/m)?.[1] || 60) : null;
    const location = entry.match(/^  - Location: (.+)/m)?.[1] || null;
    const event = { title, date, time, durationMin, location };
    try {
      eventRange(event);
      events.push(event);
    } catch { /* Skip malformed hand-edited entries without hiding the rest. */ }
  }
  return events;
}

// A multi-day event is visible on each day it overlaps. Clip to the agenda
// window first so a long-running event cannot expand into thousands of rows.
function dailyRows({ endDate, ...event }, start, end) {
  if (!event.durationMin && !endDate) {
    return event.date >= dateStamp(start) && event.date < dateStamp(end) ? [event] : [];
  }
  const span = event.time ? eventRange(event) : {
    start: new Date(`${event.date}T00:00:00`), end: new Date(`${endDate}T00:00:00`),
  };
  const rows = [];
  let cursor = new Date(Math.max(span.start, start));
  const stop = Math.min(span.end, end);
  while (cursor < stop) {
    const midnight = new Date(cursor);
    midnight.setHours(24, 0, 0, 0);
    const next = new Date(Math.min(midnight, stop));
    rows.push({
      ...event, date: dateStamp(cursor), time: event.time ? timeStamp(cursor).slice(-5) : null,
      durationMin: event.time ? Math.round((next - cursor) / 60_000) : null,
    });
    cursor = next;
  }
  return rows;
}

function agendaFor(vault, entries, { start, end }) {
  const from = dateStamp(start);
  const until = dateStamp(end);
  const events = entries.flatMap((e) => dailyRows(e, start, end));
  // Derive local deadlines on read so moving or completing a task never
  // leaves an orphan entry. Google may already have the same all-day event.
  const tasksFile = vault?.p("tasks.md");
  if (tasksFile && fs.existsSync(tasksFile)) {
    const deadlines = new Set(events.filter((e) => !e.time).map((e) => e.date + e.title));
    for (const task of parseTasks(fs.readFileSync(tasksFile, "utf8"))) {
      if (task.done || !task.due || task.due < from || task.due >= until) continue;
      const title = `Due: ${task.text}`;
      if (!deadlines.has(task.due + title)) {
        events.push({ title, date: task.due, time: null, durationMin: null, location: null });
      }
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || (a.time || "").localeCompare(b.time || ""));
}

function localConflicts(events, start, end) {
  return events.filter((event) => {
    const span = eventRange(event);
    return span.start < end && span.end > start;
  }).map((event) => event.title);
}

export function asLine({ date, time, title, location }) {
  return `${date} ${time || "(all day)"}  ${title}${location ? " · " + location : ""}`;
}

export class LocalCalendar {
  source = "local";

  constructor(vault) {
    this.vault = vault;
  }

  read() {
    return readMirror(this.vault);
  }

  async create(event) {
    const span = eventRange(event);
    saveMirror(this.vault, event, this.source);
    return { ...span, link: "" };
  }

  async conflicts(start, end) {
    return localConflicts(this.read(), start, end);
  }

  async events(days = 7) {
    return agendaFor(this.vault, this.read(), dayRange(days));
  }

  async agenda(days = 7) {
    return (await this.events(days)).map(asLine);
  }
}

export class GoogleCalendar {
  source = "google";

  constructor(cfg, vault) {
    this.vault = vault;
    this.tokenPath = path.join(cfg.repoRoot, TOKEN_FILE);
    this.calendarId = cfg.calendarId || "primary";
    this.eventsPath = `/calendars/${encodeURIComponent(this.calendarId)}/events`;
  }

  loadToken() {
    try {
      return JSON.parse(fs.readFileSync(this.tokenPath, "utf8"));
    } catch {
      throw new Error("Authorize Google Calendar with node src/index.js auth-gcal.");
    }
  }

  saveToken(token) {
    fs.writeFileSync(this.tokenPath, JSON.stringify(token, null, 2), { mode: 0o600 });
  }

  async requestToken(params) {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      redirect: "error",
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        ...params,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error("Google sign-in expired. Run node src/index.js auth-gcal.");
    const token = await res.json();
    if (!token.access_token) throw new Error("Missing Google access token.");
    return { ...token, expiry: Date.now() + token.expires_in * 1000 };
  }

  async accessToken() {
    const token = this.loadToken();
    if (token.expiry && Date.now() < token.expiry - 60_000) return token.access_token;
    if (!token.refresh_token) throw new Error("Authorize Google Calendar again.");
    const fresh = await this.requestToken({ refresh_token: token.refresh_token, grant_type: "refresh_token" });
    this.saveToken({ ...token, ...fresh });
    return fresh.access_token;
  }

  /** One-time authorization. Only accept this browser round trip on loopback. */
  async authFlow() {
    const state = randomUUID();
    const verifier = randomBytes(32).toString("base64url");
    let redirect;
    const code = await new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        const url = new URL(req.url, redirect);
        if (url.pathname !== "/" || url.searchParams.get("state") !== state) {
          res.writeHead(400).end("Invalid callback.");
          return;
        }
        const value = url.searchParams.get("code");
        res.end(value ? "Return to Synapse to finish connecting." : "Authorization canceled.");
        server.close();
        value ? resolve(value) : reject(new Error("Authorization canceled."));
      });
      const timeout = setTimeout(() => {
        server.close();
        reject(new Error("Google sign-in timed out."));
      }, 300_000);
      timeout.unref();
      server.on("close", () => clearTimeout(timeout));
      server.on("error", reject);
      server.listen(0, "127.0.0.1", () => {
        redirect = `http://127.0.0.1:${server.address().port}`;
        const params = new URLSearchParams({
          client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: "code",
          scope: SCOPE, access_type: "offline", prompt: "consent", state,
          code_challenge_method: "S256",
          code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        });
        console.log(`Open this URL in your browser and approve access\n\n${AUTH_URL}?${params}\n`);
      });
    });
    const token = await this.requestToken({
      code, redirect_uri: redirect, code_verifier: verifier, grant_type: "authorization_code",
    });
    this.saveToken(token);
    console.log("Google Calendar connected.");
  }

  async api(method, p, body) {
    const token = await this.accessToken();
    const res = await fetch(`${API}${p}`, {
      method,
      redirect: "error",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error(`Google Calendar returned status ${res.status}.`);
    return res.json();
  }

  async create(event) {
    const { title, date, time, location, attendees = [] } = event;
    const { start, end } = eventRange(event);
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const body = {
      summary: title,
      start: time ? { dateTime: start.toISOString(), timeZone } : { date },
      end: time ? { dateTime: end.toISOString(), timeZone } : { date: dateStamp(end) },
    };
    if (location) body.location = location;
    if (attendees.length) body.attendees = attendees.map((email) => ({ email }));
    const post = () => this.api("POST", this.eventsPath, body);
    const saved = await (this.vault ? this.vault.guard(post) : post());
    const result = { start, end, link: saved.htmlLink || "" };
    if (this.vault) {
      try { saveMirror(this.vault, event, this.source); }
      catch { result.warning = "The booking succeeded, but the local copy couldn’t be saved."; }
    }
    return result;
  }

  async list({ start, end }) {
    const params = new URLSearchParams({
      timeMin: start.toISOString(), timeMax: end.toISOString(),
      singleEvents: "true", orderBy: "startTime",
    });
    const events = [];
    let page;
    do {
      page = await this.api("GET", `${this.eventsPath}?${params}`);
      events.push(...(page.items || []));
      if (page.nextPageToken) params.set("pageToken", page.nextPageToken);
    } while (page.nextPageToken);
    return events.filter((event) => event.status !== "cancelled");
  }

  async conflicts(start, end) {
    const google = (await this.list({ start, end }))
      .filter((e) => e.transparency !== "transparent")
      .map((e) => e.summary || "Untitled");
    const local = this.vault ? localConflicts(readMirror(this.vault, true), start, end) : [];
    return [...google, ...local];
  }

  async events(days = 7) {
    const range = dayRange(days);
    const events = this.vault ? readMirror(this.vault, true) : [];
    for (const item of await this.list(range)) {
      const start = item.start?.dateTime ? new Date(item.start.dateTime) : null;
      const end = item.end?.dateTime ? new Date(item.end.dateTime) : null;
      const date = start ? dateStamp(start) : item.start?.date;
      if (!date) continue;
      events.push({
        title: item.summary || "Untitled", date, time: start ? timeStamp(start).slice(-5) : null,
        endDate: item.end?.date,
        durationMin: start && end ? Math.round((end - start) / 60_000) : null,
        location: item.location || null,
      });
    }
    return agendaFor(this.vault, events, range);
  }

  async agenda(days = 7) {
    return (await this.events(days)).map(asLine);
  }
}

// Keep the original JSONL storage so test calendars stay separate from the vault agenda.
export class MockCalendar extends LocalCalendar {
  source = "mock";

  constructor(vault) {
    super(vault);
    this.file = vault.p("archive", "mock-calendar.jsonl");
  }

  read() {
    if (!fs.existsSync(this.file)) return [];
    return fs.readFileSync(this.file, "utf8").split("\n").filter(Boolean).map((line) => {
      const { title, start, end, allDay, location } = JSON.parse(line);
      const when = new Date(start);
      return {
        title, date: dateStamp(when), time: allDay ? null : timeStamp(when).slice(-5),
        durationMin: allDay ? null : Math.round((new Date(end) - when) / 60_000),
        location: location || null,
      };
    });
  }

  async create(event) {
    const { start, end } = eventRange(event);
    const row = { title: event.title, start, end, allDay: !event.time, location: event.location };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.appendFileSync(this.file, JSON.stringify(row) + "\n");
    return { start, end, link: "(mock)" };
  }
}
