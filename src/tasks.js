// Markdown stays the single source of truth. Keep the metadata recognizable to
// Obsidian, and preserve hand-written annotations when tasks move between lists.
import fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dateStamp } from "./vault.js";

const HEADERS = {
  top5: "## Top 5",
  week: "## This week",
  later: "## Later",
  waiting: "## Waiting",
};
const TEMPLATE = `# Tasks

${Object.values(HEADERS).join("\n\n")}

<!-- Ranked by Synapse: urgency (📅 proximity) + importance (⏫/🔽) - age decay.
     Edit freely; the next resort respects your text and metadata. -->
`;

// Index only top-level checkboxes. Indented notes and subtasks travel with
// their parent, while other Markdown (including examples in fences) stays put.
function document(md) {
  const lines = md.split(/\r?\n/);
  const newline = md.includes("\r\n") ? "\r\n" : "\n";
  const headings = new Map();
  const entries = [];
  let bucket = "later";
  let fence = null;
  let comment = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      if (line.trim().startsWith(fence)) fence = null;
      continue;
    }
    if (comment || line.trimStart().startsWith("<!--")) {
      comment = !line.includes("-->");
      continue;
    }
    fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) continue;
    if (/^##\s/.test(line)) {
      bucket = Object.keys(HEADERS).find((key) => HEADERS[key] === line.trim()) || "later";
      if (line.trim() === HEADERS[bucket] && !headings.has(bucket)) headings.set(bucket, i);
      continue;
    }
    const match = /^- \[([ xX])\]\s+(.+)$/.exec(line);
    if (!match) continue;
    const done = match[1] !== " ";
    const value = match[2];
    const due = value.match(/📅 (\d{4}-\d{2}-\d{2})/)?.[1] || null;
    const added = value.match(/➕ (\d{4}-\d{2}-\d{2})/)?.[1] || null;
    const completed = done ? value.match(/✅ (\d{4}-\d{2}-\d{2})/)?.[1] || null : null;
    const priority = value.includes("⏫") ? "high" : value.includes("🔽") ? "low" : "normal";
    const body = done ? value.replace(/✅ \d{4}-\d{2}-\d{2}|<!-- waiting -->/g, "") : value;
    const text = body
      .replace(/(?:📅|➕) \d{4}-\d{2}-\d{2}/g, "")
      .replace(/[⏫🔽]/gu, "")
      .trim();
    const waiting = done && value.endsWith("<!-- waiting -->");
    const start = i;
    while (/^(?: {2,}|\t)/.test(lines[i + 1] || "")) i++;
    const task = { text, done, due, added, priority, bucket: waiting ? "waiting" : bucket };
    entries.push({ task, completed, start, end: i, lines: lines.slice(start, i + 1) });
  }
  return { lines, entries, headings, newline };
}

export function parseTasks(md) {
  return document(md).entries.map((entry) => entry.task);
}

function age(t, now) {
  return (Date.parse(dateStamp(now)) - Date.parse(t.added)) / 86_400_000;
}

export function score(t, now = new Date()) {
  let s = 0;
  if (t.priority === "high") s += 40;
  if (t.priority === "low") s -= 20;
  if (t.due) {
    // Calendar day differences stay exact across DST changes.
    const days = (Date.parse(t.due) - Date.parse(dateStamp(now))) / 86_400_000;
    if (days < 0) s += 100;
    else if (days === 0) s += 50;
    else if (days <= 2) s += 30;
    else if (days <= 7) s += 15;
  } else if (t.added && age(t, now) > 30) s -= 10;
  return s;
}

function ranked(tasks, now) {
  const open = tasks.filter((t) => !t.done);
  const waiting = open.filter((t) => t.bucket === "waiting");
  const rankable = open.filter((t) => t.bucket !== "waiting")
    .sort((a, b) => score(b, now) - score(a, now));
  const top5 = rankable.slice(0, 5).filter((t) => score(t, now) > 0);
  const rest = rankable.slice(top5.length);
  const nextWeek = Date.parse(dateStamp(now)) + 7 * 86_400_000;
  const week = rest.filter((t) => score(t, now) >= 15 || (t.due && Date.parse(t.due) <= nextWeek));
  const inWeek = new Set(week);
  const later = rest.filter((t) => !inWeek.has(t));
  return { top5, week, later, waiting };
}

function taskLine(t, completed = null) {
  const meta =
    (t.due ? ` 📅 ${t.due}` : "") +
    (t.priority === "high" ? " ⏫" : t.priority === "low" ? " 🔽" : "") +
    (t.added ? ` ➕ ${t.added}` : "") +
    (completed ? ` ✅ ${completed}` : "") +
    (completed && t.bucket === "waiting" ? " <!-- waiting -->" : "");
  return `- [${t.done ? "x" : " "}] ${t.text}${meta}`;
}

// Reuse untouched rows verbatim. Keep checked-off tasks from Obsidian in
// place until the explicit cleanup command moves them into the archive.
function layout(doc, groups, removed = new Set()) {
  const rows = new Map();
  const skip = new Set();
  for (const entry of doc.entries) {
    if (entry.task.done && !removed.has(entry)) continue;
    rows.set(entry.task, entry.lines);
    for (let i = entry.start; i <= entry.end; i++) skip.add(i);
  }
  const lines = doc.lines.slice();
  for (const [bucket, tasks] of Object.entries(groups)) {
    const header = HEADERS[bucket];
    const rowsText = tasks.flatMap((t) => rows.get(t) || [taskLine(t)]);
    const index = doc.headings.get(bucket);
    if (index === undefined) lines.push("", header, ...rowsText, "");
    else lines[index] = [lines[index], ...rowsText].join(doc.newline);
  }
  return lines.filter((_, i) => !skip.has(i)).join(doc.newline);
}

export function render(tasks, now = new Date()) {
  const groups = ranked(tasks, now);
  for (const t of tasks.filter((t) => t.done)) (groups[t.bucket] || groups.later).push(t);
  return layout(document(TEMPLATE), groups);
}

function read(file, fallback = "") {
  return document(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : fallback);
}

function readOpen(vault) {
  return read(vault.p("tasks.md"), TEMPLATE);
}

function replaceFile(file, content) {
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(tmp, content, { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function save(vault, doc, removed = new Set()) {
  const groups = ranked(doc.entries.filter((e) => !removed.has(e)).map((e) => e.task), new Date());
  replaceFile(vault.p("tasks.md"), layout(doc, groups, removed));
  return groups;
}

const norm = (text) => text.normalize("NFC").toLowerCase().replace(/\s+/gu, " ").trim();

function validate(task) {
  if (typeof task.text !== "string" || !task.text.trim()) throw new RangeError("Enter a task.");
  task.text = task.text.trim().replace(/[\r\n]+/g, " ");
  if (/[⏫🔽]|(?:📅|➕|✅) \d{4}-\d{2}-\d{2}|<!-- waiting -->/u.test(task.text))
    throw new RangeError("Use the date and priority controls instead of task metadata in the title.");
  if (!["normal", "low", "high"].includes(task.priority))
    throw new RangeError("Choose a valid priority.");
  if (task.bucket !== null && (typeof task.bucket !== "string" || !Object.hasOwn(HEADERS, task.bucket)))
    throw new RangeError("Choose a valid task list.");
  if (task.due !== null && (typeof task.due !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(task.due) || !Number.isFinite(Date.parse(task.due)) ||
      new Date(task.due).toISOString().slice(0, 10) !== task.due))
    throw new RangeError("Choose a valid due date.");
}

function duplicate(doc, text, except) {
  const key = norm(text);
  return doc.entries.find((e) => e !== except && !e.task.done && norm(e.task.text) === key);
}

function entryFor(task, details = []) {
  return { task, lines: [taskLine(task), ...details] };
}

export function addTask(vault, { cleaned, due = null, priority = "normal", bucket = null }) {
  const task = { text: cleaned, done: false, added: dateStamp(), due, priority, bucket };
  validate(task);
  const doc = readOpen(vault);
  const dup = duplicate(doc, task.text);
  if (dup) return { bucket: null, duplicate: true, existing: dup.task.text };
  doc.entries.push(entryFor(task));
  const groups = save(vault, doc);
  return { bucket: Object.keys(groups).find((key) => groups[key].includes(task)), duplicate: false };
}

function findOpen(doc, text) {
  const matches = doc.entries.filter((e) => !e.task.done && e.task.text === text);
  if (matches.length > 1) throw new RangeError("Two tasks have this title. Rename one in tasks.md first.");
  return matches[0];
}

export function editTask(vault, text, changes) {
  const doc = readOpen(vault);
  const entry = findOpen(doc, text);
  if (!entry) return false;
  const next = { ...entry.task };
  for (const key of ["text", "due", "priority", "bucket"]) {
    if (Object.hasOwn(changes, key) && changes[key] !== undefined) next[key] = changes[key];
  }
  validate(next);
  if (duplicate(doc, next.text, entry)) throw new RangeError("An open task already has that title.");
  entry.task = next;
  entry.lines[0] = taskLine(next);
  save(vault, doc);
  return true;
}

function archive(vault, doc, entries) {
  const file = vault.p("archive", "done-tasks.md");
  fs.mkdirSync(vault.p("archive"), { recursive: true });
  const md = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const lines = entries.flatMap((e) => [
    taskLine({ ...e.task, done: true }, e.completed || dateStamp()), ...e.lines.slice(1),
  ]);
  // Write the destination first. Even a failed second write leaves a copy.
  fs.appendFileSync(file, (md && !md.endsWith("\n") ? "\n" : "") + lines.join("\n") + "\n");
  save(vault, doc, new Set(entries));
}

export function completeTask(vault, text) {
  const doc = readOpen(vault);
  const entry = findOpen(doc, text);
  if (!entry) return false;
  archive(vault, doc, [entry]);
  return true;
}

export function listTasks(vault) {
  const now = new Date();
  const groups = ranked(readOpen(vault).entries.map((e) => e.task), now);
  return Object.entries(groups).flatMap(([bucket, tasks]) =>
    tasks.map((t) => ({ ...t, bucket, score: score(t, now) }))
  );
}

// Older archives only have a title and completion date. IDs identify the
// exact archived occurrence, even if a recurring task has the same name.
function completedEntries(vault) {
  const file = vault.p("archive", "done-tasks.md");
  const doc = read(file);
  const counts = new Map();
  const entries = [];
  for (const [source, data] of [["archive", doc], ["tasks", readOpen(vault)]]) {
    for (const e of data.entries) {
      if (!e.task.done) continue;
      const key = createHash("sha256").update(source + "\n" + e.lines.join("\n")).digest("base64url");
      const count = counts.get(key) || 0;
      counts.set(key, count + 1);
      entries.push({ ...e, source, id: key + "-" + count });
    }
  }
  return { file, doc, entries: entries.reverse() };
}

export function listCompleted(vault) {
  return completedEntries(vault).entries.map(({ task, completed, id }) => ({ ...task, completed, id }));
}

export function restoreTask(vault, id) {
  const { file, doc, entries } = completedEntries(vault);
  const entry = entries.find((e) => e.id === id);
  if (!entry) return false;
  const open = readOpen(vault);
  const task = { ...entry.task, done: false };
  if (duplicate(open, task.text)) throw new RangeError("An open task already has that title.");
  if (entry.source === "tasks") {
    const existing = open.entries.find((e) => e.start === entry.start);
    existing.task = task;
    existing.lines[0] = taskLine(task);
    save(vault, open);
  } else {
    open.entries.push(entryFor(task, entry.lines.slice(1)));
    save(vault, open);
    doc.lines.splice(entry.start, entry.end - entry.start + 1);
    replaceFile(file, doc.lines.join(doc.newline));
  }
  return true;
}

export function resort(vault) {
  save(vault, readOpen(vault));
}

export function listRanked(vault) {
  return listTasks(vault).map((t) =>
    `${String(t.score).padStart(4)}  ${t.bucket === "waiting" ? "⏸ " : ""}${t.text}${t.due ? ` (due ${t.due})` : ""}`
  );
}

export function cleanup(vault) {
  const now = new Date();
  const doc = readOpen(vault);
  const done = doc.entries.filter((e) => e.task.done);
  const stale = doc.entries.map((e) => e.task)
    .filter((t) => !t.done && !t.due && t.added && age(t, now) > 30);
  if (done.length) archive(vault, doc, done);
  else save(vault, doc);
  return { archived: done.length, stale: stale.map((t) => t.text) };
}
