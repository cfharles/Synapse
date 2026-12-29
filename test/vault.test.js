import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Vault, slugify } from "../src/vault.js";

const template = fileURLToPath(new URL("../vault-template", import.meta.url));

function temp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-vault-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  return root;
}

function vault(t) {
  const root = temp(t);
  fs.cpSync(template, root, { recursive: true });
  return new Vault(root);
}

test("uninitialized vault inside another repository gets its own undo history", (t) => {
  const root = temp(t);
  const parentGit = (...args) => execFileSync("git", args, {
    cwd: root, stdio: "pipe", encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: root, TMPDIR: root },
  });
  parentGit("init", "--quiet");
  fs.writeFileSync(path.join(root, "unrelated.txt"), "Do not touch");
  parentGit("add", "unrelated.txt");
  const child = path.join(root, "nested");
  fs.cpSync(template, child, { recursive: true });
  const v = new Vault(child);
  assert.equal(v.undoStatus().ok, false);
  assert.equal(fs.existsSync(v.p(".git")), false);
  v.capture("Text\nwith quotes and café.");
  assert.equal(v.undoStatus().ok, false);
  assert.match(fs.readFileSync(v.p("archive/capture.log"), "utf8"), /Text\nwith quotes and café\./);
  v.commit("synapse: captured");
  assert.equal(v.git("rev-list", "--count", "HEAD").trim(), "2");
  assert.equal(parentGit("ls-files"), "unrelated.txt\n");
  assert.equal(parentGit("diff", "--cached", "--name-only"), "unrelated.txt\n");
  assert.equal(v.undoLast().ok, true);
  assert.equal(v.undoLast().ok, false);
  assert.equal(fs.existsSync(v.p("memory/agent-rules.md")), true);
});

test("checkpoint and undo isolate manual edits, reject stale IDs and protect initial setup", (t) => {
  const v = vault(t);
  v.ensureRepo();
  assert.equal(v.undoLast().ok, false);
  fs.writeFileSync(v.p("tasks.md"), "A manual note.\n");
  v.capture("Plan");
  fs.appendFileSync(v.p("tasks.md"), "- [ ] Plan\n");
  v.commit("synapse: added task");
  const status = v.undoStatus();
  assert.equal(status.ok, true);
  assert.equal(status.summary, "synapse: added task");
  assert.equal(v.undoLast("wrong id").ok, false);
  assert.equal(v.undoLast(status.id).ok, true);
  assert.equal(fs.readFileSync(v.p("tasks.md"), "utf8"), "A manual note.\n");
  assert.equal(v.undoStatus().ok, false);
  v.capture("Keep this");
  v.commit("synapse: captured");
  fs.appendFileSync(v.p("tasks.md"), "Edited by hand.\n");
  assert.equal(v.undoLast().ok, false);
  assert.match(fs.readFileSync(v.p("archive/capture.log"), "utf8"), /Keep this/);
  v.checkpoint();
  assert.equal(v.undoLast().ok, false);
});

test("Synapse leaves unrelated files and staged changes alone", (t) => {
  const v = vault(t);
  fs.writeFileSync(v.p("credentials.json"), "private");
  v.ensureRepo();
  assert.doesNotMatch(v.git("ls-files"), /credentials/);
  fs.writeFileSync(v.p("custom.md"), "user file");
  v.git("add", "custom.md");
  v.capture("Review plans");
  v.commit("synapse: captured");
  assert.equal(v.git("diff", "--cached", "--name-only"), "custom.md\n");
  fs.appendFileSync(v.p("tasks.md"), "Staged change");
  v.git("add", "tasks.md");
  assert.throws(() => v.checkpoint(), /staged/);
  assert.match(v.git("show", ":tasks.md"), /Staged change/);
});

test("manual edits between question and answer survive undo, including after a failed request", async (t) => {
  const v = vault(t);
  v.capture("Dinner Wednesday");
  await assert.rejects(v.guard(async () => {
    fs.appendFileSync(v.p("tasks.md"), "- [ ] From Obsidian\n");
    throw new Error("Offline");
  }), /Offline/);
  v.appendInbox("Needs review", "Dinner Wednesday");
  v.commit("synapse: saved to inbox");
  assert.equal(v.undoLast().ok, true);
  assert.match(fs.readFileSync(v.p("tasks.md"), "utf8"), /From Obsidian/);
  assert.doesNotMatch(fs.readFileSync(v.p("inbox.md"), "utf8"), /Dinner Wednesday/);
  assert.equal(fs.existsSync(v.p("archive/capture.log")), false);
});

test("concurrent edits of a partially filed item disable ambiguous undo", async (t) => {
  const v = vault(t);
  v.capture("Lunch and groceries");
  fs.appendFileSync(v.p("tasks.md"), "- [ ] Groceries\n");
  await v.guard(async () => {
    fs.appendFileSync(v.p("tasks.md"), "- [ ] From Obsidian\n");
  });
  v.commit("synapse: added tasks");
  assert.equal(v.undoLast().ok, false);
  assert.match(fs.readFileSync(v.p("tasks.md"), "utf8"), /From Obsidian/);
});

test("new Unicode thoughts use unique safe filenames and link to a shared hub", (t) => {
  const v = vault(t);
  assert.equal(slugify(" Café du Monde "), "cafe-du-monde");
  assert.equal(slugify("../旅行"), "旅行");
  const thought = { title: "京都の旅", raw: "📝 京都!", cleaned: "京都の旅",
    links: [{ target: "旅行", isNewHub: true, reason: "Planning" }] };
  const first = v.writeThought(thought);
  const second = v.writeThought(thought);
  assert.equal(second, first + "-2");
  const hub = fs.readFileSync(v.p("notes/旅行.md"), "utf8");
  assert.ok(hub.includes("[[" + first + "]]") && hub.includes("[[" + second + "]]"));
  assert.match(fs.readFileSync(v.p("thoughts", first + ".md"), "utf8"), /📝 京都!/);
  assert.equal(v.index().some((x) => x.name === "旅行" && x.isHub), true);
  assert.throws(() => v.p("../other.md"), /relative/);
  fs.symlinkSync(v.p("inbox.md"), v.p("notes", "away.md"));
  assert.throws(() => v.appendTopicNote({ topic: "away", cleaned: "Hi" }), /symbolic link/);
});

test("thought metadata preserves proper names, safely encodes user text and links the real hub file", (t) => {
  const v = vault(t);
  const title = 'Kyoto: "Day One"\n---';
  const name = v.writeThought({
    title, raw: "Day one", cleaned: "Day one", tags: ["travel", "café", "a]\n---"],
    links: [{ target: "Kyoto itinerary", isNewHub: true, reason: "Travel" }],
  });
  const md = fs.readFileSync(v.p("thoughts", name + ".md"), "utf8");
  assert.equal(JSON.parse(md.match(/^title: (.*)$/m)[1]), title);
  assert.match(md, /^tags: \[travel, café, a\]$/m);
  assert.equal(md.match(/^---$/gm).length, 2);
  assert.ok(md.includes("[[kyoto-itinerary]]") && fs.existsSync(v.p("notes/kyoto-itinerary.md")));
});

test("init is repeatable without Git identity and refuses to overwrite a non-vault", (t) => {
  const cwd = temp(t);
  fs.cpSync(template, path.join(cwd, "vault-template"), { recursive: true });
  const initScript = fileURLToPath(new URL("../src/init.js", import.meta.url));
  const run = (root) => execFileSync(process.execPath, [initScript], {
    cwd, stdio: "pipe", encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: cwd, SYNAPSE_VAULT: root, GIT_CONFIG_NOSYSTEM: "1" },
  });
  const root = path.join(cwd, "private");
  assert.throws(() => run(path.join(cwd, "vault-template")), /private directory/);
  run(root);
  const v = new Vault(root);
  fs.writeFileSync(v.p("inbox.md"), "Original contents");
  run(root);
  assert.equal(v.git("rev-list", "--count", "HEAD").trim(), "1");
  assert.equal(fs.readFileSync(v.p("inbox.md"), "utf8"), "Original contents");
  const other = path.join(cwd, "other");
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, "tasks.md"), "existing");
  assert.throws(() => run(other), /empty directory/);
  assert.equal(fs.readFileSync(path.join(other, "tasks.md"), "utf8"), "existing");
  assert.equal(fs.existsSync(path.join(other, ".git")), false);
});
