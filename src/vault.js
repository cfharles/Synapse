import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

// ---------- helpers ----------

export function slugify(s) {
  const slug = s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  // Keep the date, extension and suffix under the filesystem byte limit.
  const chars = Array.from(slug).slice(0, 60);
  while (Buffer.byteLength(chars.join("")) > 232) chars.pop();
  return chars.join("").replace(/-+$/, "") || "untitled";
}

export function dateStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function timeStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${dateStamp(d)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Track only the files Synapse edits. Avoid sweeping credentials, Obsidian
// settings or unrelated files into the vault history.
const TRACKED = [
  "tasks.md", "calendar-mirror.md", "inbox.md", "memory/agent-rules.md",
  "memory/corrections.log", "archive/.gitkeep", "archive/done-tasks.md",
  "archive/capture.log", "archive/mock-calendar.jsonl", "archive/corrections-*.log",
  ":(glob)thoughts/*.md", ":(glob)notes/*.md",
];
const INITIAL = "synapse: vault initialized";

export class Vault {
  constructor(root) {
    this.root = path.resolve(root);
    if (!fs.existsSync(this.p("memory", "agent-rules.md"))) {
      throw new Error(
        `No vault at ${root} (memory/agent-rules.md missing). Run: npm run init`
      );
    }
  }

  p(...parts) {
    let file = this.root;
    for (const part of parts.flatMap((p) => p.split(path.sep))) {
      if (!part || part === "." || part === "..")
        throw new Error("Expected a relative vault path.");
      file = path.join(file, part);
      if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink())
        throw new Error("A managed vault path cannot be a symbolic link.");
    }
    return file;
  }

  readRules() {
    return fs.readFileSync(this.p("memory", "agent-rules.md"), "utf8");
  }

  /** Guardrail #2: raw words are persisted before anything else happens. */
  capture(rawMessage) {
    this.checkpoint();
    const dir = this.p("archive");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      this.p("archive", "capture.log"),
      `\n[${timeStamp()}]\n${rawMessage}\n`
    );
  }

  /** Titles of all existing notes, for the linker's context. */
  index() {
    const entries = [];
    for (const dir of ["thoughts", "notes"]) {
      const full = this.p(dir);
      if (!fs.existsSync(full)) continue;
      for (const d of fs.readdirSync(full, { withFileTypes: true })) {
        if (!d.isFile() || !d.name.endsWith(".md")) continue;
        const f = d.name;
        const name = f.replace(/\.md$/, "");
        const head = fs.readFileSync(path.join(full, f), "utf8").slice(0, 400);
        const isHub = /^type:\s*hub/m.test(head);
        entries.push({ name, dir, isHub });
      }
    }
    return entries;
  }

  writeThought({ title, raw, cleaned, tags = [], links = [] }) {
    const dir = this.p("thoughts");
    fs.mkdirSync(dir, { recursive: true });
    const base = `${dateStamp()}-${slugify(title)}`;
    let file = this.p("thoughts", `${base}.md`);
    for (let i = 2; fs.existsSync(file); i++) {
      file = this.p("thoughts", `${base}-${i}.md`);
    }
    // Hub notes use slugged filenames. Link the actual filename so these
    // wikilinks resolve in Obsidian as well as in Synapse's graph.
    const linkLines = links.length
      ? links.map((l) => `- [[${l.isNewHub ? slugify(l.target) : l.target}]]: ${l.reason}`).join("\n")
      : "_(no links earned yet)_";
    const safeTags = tags.map((tag) => tag.trim().replace(/[^\p{L}\p{M}\p{N}_/-]+/gu, "-")
      .replace(/^-+|-+$/g, "")).filter(Boolean);
    const body = `---
date: ${timeStamp()}
type: thought
title: ${JSON.stringify(title)}
tags: [${safeTags.join(", ")}]
---

## Raw

${raw}

## Cleaned

${cleaned}

## Links

${linkLines}
`;
    fs.writeFileSync(file, body, { flag: "wx" });
    const noteName = path.basename(file, ".md");
    for (const l of links) this.linkIntoHub(l, noteName);
    return noteName;
  }

  /** Create a new hub when proposed; append a backlink when the hub exists. */
  linkIntoHub(link, thoughtName) {
    const exact = !link.isNewHub && !/[\\/]/.test(link.target) &&
      Buffer.byteLength(link.target) <= 250 && this.p("notes", `${link.target}.md`);
    const hubPath = exact && fs.existsSync(exact) ? exact : this.p("notes", `${slugify(link.target)}.md`);
    if (link.isNewHub && !fs.existsSync(hubPath)) {
      fs.mkdirSync(this.p("notes"), { recursive: true });
      fs.writeFileSync(
        hubPath,
        `---
type: hub
tags: []
---

# ${link.target}

## Thoughts on this theme

- [[${thoughtName}]]
`
      );
      return;
    }
    if (fs.existsSync(hubPath)) {
      const txt = fs.readFileSync(hubPath, "utf8");
      if (
        /## Thoughts on this theme/.test(txt) &&
        !txt.includes(`[[${thoughtName}]]`)
      ) {
        fs.writeFileSync(hubPath, txt.trimEnd() + `\n- [[${thoughtName}]]\n`);
      }
    }
  }

  // (task writing lives in tasks.js — the ranking engine owns tasks.md)

  appendTopicNote({ topic, cleaned }) {
    const dir = this.p("notes");
    fs.mkdirSync(dir, { recursive: true });
    const file = this.p("notes", `${slugify(topic)}.md`);
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, `---\ntype: note\ntags: []\n---\n\n# ${topic}\n`);
    }
    fs.appendFileSync(file, `\n- ${cleaned} _(added ${dateStamp()})_\n`);
    return slugify(topic);
  }

  /** Lightweight local mirror of booked events (GCal is the source of truth). */
  appendCalendarMirror(line) {
    const file = this.p("calendar-mirror.md");
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, "# Calendar — booked by Synapse\n");
    }
    fs.appendFileSync(file, `${line}\n`);
  }

  /** Fallback buffer: anything not routable yet lands here, never dropped. */
  appendInbox(label, raw) {
    fs.appendFileSync(
      this.p("inbox.md"),
      `\n- **[${label}]** ${raw} _(captured ${timeStamp()})_\n`
    );
  }

  // ---------- git: every write is one commit; undo = revert last ----------

  git(...args) {
    // Explicit paths prevent Git from walking up into the application repo.
    // Supply a local identity without changing the user's Git configuration.
    const env = { ...process.env };
    for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR",
      "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY", "GOOGLE_CLIENT_SECRET"]) delete env[key];
    return execFileSync("git", [
      "--git-dir=.git", "--work-tree=.",
      "-c", "user.name=Synapse", "-c", "user.email=synapse@localhost",
      "-c", "commit.gpgsign=false", ...args,
    ], { cwd: this.root, env, encoding: "utf8", stdio: "pipe" });
  }

  ensureRepo() {
    const dir = this.p(".git");
    if (!fs.existsSync(dir)) {
      this.git("init", "--quiet");
      this.record(INITIAL);
    } else if (!fs.statSync(dir).isDirectory()) {
      throw new Error("The vault needs its own Git directory.");
    }
  }

  pending() {
    const changes = this.git("--no-optional-locks", "status", "--porcelain=v1", "--no-renames",
      "--untracked-files=all", "-z", "--", ...TRACKED).split("\0").filter(Boolean);
    if (changes.some((change) => ![" ", "?"].includes(change[0]))) {
      throw new Error("Finish your staged vault changes first.");
    }
    return changes.map((change) => change.slice(3));
  }

  record(message, files = this.pending()) {
    if (!files.length) return false;
    this.git("--literal-pathspecs", "add", "-A", "--", ...files);
    this.git("--literal-pathspecs", "commit", "--only", "-m", message, "--", ...files);
    return true;
  }

  // A later undo must never revert a pre-existing edit made in Obsidian.
  checkpoint() {
    this.ensureRepo();
    this.record("Preserve manual vault changes");
    this.mixed = false;
  }

  // During a model call or a question, Obsidian may change other files.
  // Commit only those new edits separately. If a user edits a file already
  // changed by this filing, both versions are intertwined: disable one-click
  // undo rather than silently reverting a user's work.
  async guard(wait) {
    this.ensureRepo();
    const stamp = (name) => {
      const stat = fs.statSync(this.p(name), { throwIfNoEntry: false, bigint: true });
      return stat && `${stat.ino}:${stat.ctimeNs}:${stat.size}`;
    };
    const before = new Map(this.pending().map((name) => [name, stamp(name)]));
    try {
      return await wait();
    } finally {
      const after = this.pending();
      for (const [name, saved] of before) {
        if (!after.includes(name) || stamp(name) !== saved) this.mixed = true;
      }
      this.record("Preserve manual vault changes", after.filter((name) => !before.has(name)));
    }
  }

  commit(message) {
    this.ensureRepo();
    return this.record(this.mixed ? "Preserve concurrent edits during " + message : message);
  }

  undoStatus() {
    const empty = { ok: false, reason: "No recent Synapse change to undo." };
    try {
      if (!fs.statSync(this.p(".git"), { throwIfNoEntry: false })?.isDirectory()) return empty;
      const [id, parents, summary] = this.git("log", "-1", "--format=%H%x00%P%x00%s").trim().split("\0");
      if (!parents || parents.includes(" ") || !summary.startsWith("synapse:") || summary === INITIAL) return empty;
      if (this.pending().length || this.git("diff", "--cached", "--name-only"))
        return { ok: false, reason: "Your vault has uncommitted changes. Save them before undoing." };
      return { ok: true, id, summary };
    } catch {
      return { ok: false, reason: "Check the Git history and staged changes in your vault." };
    }
  }

  undoLast(expectedId) {
    const last = this.undoStatus();
    if (!last.ok) return last;
    if (expectedId !== undefined && expectedId !== last.id)
      return { ok: false, reason: "Your vault changed. Refresh before undoing." };
    this.git("revert", "--no-edit", last.id);
    return { ok: true, reverted: last.summary };
  }
}
