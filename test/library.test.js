import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Vault } from "../src/vault.js";
import { library, readInbox } from "../src/library.js";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-library-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  for (const dir of ["memory", "thoughts", "notes"]) fs.mkdirSync(path.join(root, dir));
  fs.writeFileSync(path.join(root, "memory/agent-rules.md"), "");
  return new Vault(root);
}

test("empty vault has an empty graph and no inbox to resolve", (t) => {
  const v = fixture(t);
  assert.deepEqual(library(v), { entries: [], graph: { nodes: [], edges: [] } });
  assert.deepEqual(readInbox(v), []);
  assert.equal(readInbox(v, "missing"), false);
  assert.equal(fs.existsSync(v.p("inbox.md")), false);
});

test("frontmatter preserves quoted thought titles and Markdown inside raw and cleaned sections", (t) => {
  const v = fixture(t);
  const title = 'Kyoto: a "quiet" morning';
  const raw = "# Early trains\n\n## Notes\nStay near the station.\n<!-- scratch -->\ntags: [personal]";
  const cleaned = "Stay near Kyoto Station.\n\n## Plan\n- Visit the garden.";
  const name = v.writeThought({ title, raw, cleaned, tags: ["travel", "京都"] });
  const file = v.p("thoughts", name + ".md");
  const source = fs.readFileSync(file, "utf8").replace(/\n/g, "\r\n");
  fs.writeFileSync(file, source);
  const [entry] = library(v).entries;
  assert.equal(entry.name, name);
  assert.equal(entry.title, title);
  assert.equal(entry.type, "thought");
  assert.deepEqual(entry.tags, ["travel", "京都"]);
  assert.equal(entry.raw, raw);
  assert.equal(entry.cleaned, cleaned);
  assert.deepEqual(entry.links, []);
  assert.equal(fs.readFileSync(file, "utf8"), source);
});

test("legacy thoughts fall back to their filename, ordered by capture date", (t) => {
  const v = fixture(t);
  for (const [name, date] of [
    ["2026-07-12-act-sooner", "2026-07-12 08:04"],
    ["2026-07-10-watch_closely", "2026-07-10 14:31"],
  ]) {
    fs.writeFileSync(v.p("thoughts", name + ".md"), [
      "---", "date: " + date, "tags: ['design', feedback]", "---",
      "## Raw", "My idea", "## Cleaned", "The clearer version.", "## Links", "_(no links earned yet)_",
    ].join("\n"));
  }
  const { entries } = library(v);
  assert.deepEqual(entries.map((e) => e.title), ["Act sooner", "Watch closely"]);
  assert.equal(entries[0].date, "2026-07-12 08:04");
  assert.deepEqual(entries[1].tags, ["design", "feedback"]);
  assert.equal(entries[1].cleaned, "The clearer version.");
});

test("plain Markdown notes keep their own sections without treating prose as metadata", (t) => {
  const v = fixture(t);
  const text = "Title ideas\n\ntitle: first draft\n\n## Cleaned\nKeep this heading too.";
  fs.writeFileSync(v.p("notes/studio.md"), "# Studio\n\n" + text + "\n<!-- reminder -->\n");
  v.appendTopicNote({ topic: "Reading list", cleaned: "First book" });
  v.appendTopicNote({ topic: "Reading list", cleaned: "Second book" });
  const { entries } = library(v);
  assert.equal(entries.length, 2);
  const note = entries.find((e) => e.name === "studio");
  assert.equal(note.title, "Studio");
  assert.equal(note.type, "note");
  assert.equal(note.cleaned, text);
  assert.equal(note.raw, "");
  const reading = entries.find((e) => e.name === "reading-list");
  assert.equal(reading.title, "Reading list");
  assert.match(reading.cleaned, /First book[\s\S]*Second book/);
});

test("graph resolves paths, extensions, aliases, heading fragments and missing references", (t) => {
  const v = fixture(t);
  const name = v.writeThought({
    title: "Where to walk", raw: "[[Studio Journal]] and [[notes/ROUTE.md#Park|an itinerary]]",
    cleaned: "Walk [[route]] to [[Garden]].",
    links: [{ target: "Studio Journal", isNewHub: true, reason: "Daily routine" }],
  });
  fs.writeFileSync(v.p("notes/route.md"), "# Route\n[[route]]\n[[" + name + "]]");
  const { entries, graph } = library(v);
  assert.deepEqual(entries.find((e) => e.name === name).links, ["studio-journal", "route", "Garden"]);
  assert.equal(graph.nodes.find((n) => n.id === "Garden").type, "reference");
  assert.equal(graph.nodes.find((n) => n.id === "studio-journal").type, "hub");
  assert.equal(graph.nodes.length, 4);
  assert.equal(graph.edges.length, 3);
  assert.ok(graph.edges.every((edge) => edge.source !== edge.target &&
    [edge.source, edge.target].includes(name)));
});

test("inbox resolution removes one duplicate, protects multiline neighbors, and rejects stale IDs", (t) => {
  const v = fixture(t);
  const duplicate = "- **[Needs review]** Same note _(captured 2026-07-12 09:14)_";
  const prefix = "# Inbox\n\n- **[Manual]** Keep my unfinished row\n\n";
  const other = "- **[Other]** One line\n- Another line\nKeep [[detail]] _(captured 2026-07-12 09:13)_";
  const file = v.p("inbox.md");
  fs.writeFileSync(file, prefix + other + "\n" + duplicate + "\n" + duplicate);
  const [latest, earlier, multiline] = readInbox(v);
  assert.notEqual(latest.id, earlier.id);
  assert.equal(latest.label, "Needs review");
  assert.equal(latest.date, "2026-07-12 09:14");
  assert.equal(multiline.text, "One line\n- Another line\nKeep [[detail]]");
  assert.equal(readInbox(v, latest.id), true);
  assert.equal(readInbox(v, latest.id), false);
  assert.deepEqual(readInbox(v), [earlier, multiline]);
  assert.equal(fs.readFileSync(file, "utf8"), prefix + other + "\n" + duplicate + "\n");
  assert.equal(readInbox(v, multiline.id), true);
  assert.deepEqual(readInbox(v), [earlier]);
  assert.ok(fs.readFileSync(file, "utf8").startsWith(prefix));
});

test("a modified inbox item survives a stale resolve request", (t) => {
  const v = fixture(t);
  v.appendInbox("Needs review", "Buy film tomorrow");
  const [{ id }] = readInbox(v);
  const file = v.p("inbox.md");
  const revised = fs.readFileSync(file, "utf8").replace("tomorrow", "next week");
  fs.writeFileSync(file, revised);
  assert.equal(readInbox(v, id), false);
  assert.equal(fs.readFileSync(file, "utf8"), revised);
});
