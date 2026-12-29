import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Vault, dateStamp } from "../src/vault.js";
import {
  addTask, cleanup, completeTask, editTask, listCompleted, listRanked,
  listTasks, parseTasks, render, resort, restoreTask, score,
} from "../src/tasks.js";

function fixture(t, md) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-tasks-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  fs.mkdirSync(path.join(root, "memory"));
  fs.writeFileSync(path.join(root, "memory", "agent-rules.md"), "");
  if (md) fs.writeFileSync(path.join(root, "tasks.md"), md);
  return new Vault(root);
}
const read = (vault) => fs.readFileSync(vault.p("tasks.md"), "utf8");

test("rank date-only deadlines by local day and decay stale tasks after 30 days", () => {
  const now = new Date(2026, 2, 29, 23, 58);
  assert.equal(score({ due: "2026-03-28" }, now), 100);
  assert.equal(score({ due: "2026-03-29", priority: "low" }, now), 30);
  assert.equal(score({ due: "2026-03-31", priority: "high" }, now), 70);
  assert.equal(score({ due: "2026-04-05" }, now), 15);
  assert.equal(score({ due: "2026-04-06" }, now), 0);
  assert.equal(score({ added: "2026-02-27" }, now), 0);
  assert.equal(score({ added: "2026-02-26" }, now), -10);
});

test("ranking places five priorities at the top, then the week, later and waiting", (t) => {
  const v = fixture(t);
  for (let i = 0; i < 6; i++) {
    const { bucket } = addTask(v, { cleaned: "Call " + i, priority: "high" });
    assert.equal(bucket, i === 5 ? "week" : "top5");
  }
  addTask(v, { cleaned: "Buy film" });
  addTask(v, { cleaned: "Ask for approval", bucket: "waiting", priority: "high" });
  assert.deepEqual(listTasks(v).map((x) => x.bucket), [
    "top5", "top5", "top5", "top5", "top5", "week", "later", "waiting",
  ]);
  assert.match(listRanked(v).at(-1), /⏸ Ask for approval/);
  const md = read(v);
  resort(v);
  assert.equal(read(v), md);
  assert.equal(render(parseTasks(md)), md);
});

test("only entire normalized titles deduplicate, including Unicode", (t) => {
  const v = fixture(t);
  for (const cleaned of ["Call", "Call Jules", "電話", "写真", "📝", "C#", "C++", "Café"]) {
    assert.equal(addTask(v, { cleaned }).duplicate, false);
  }
  assert.equal(addTask(v, { cleaned: "CALL   Jules" }).existing, "Call Jules");
  assert.equal(addTask(v, { cleaned: "Cafe\u0301" }).existing, "Café");
  assert.equal(listTasks(v).length, 8);
});

test("edits and one-click completion / restore preserve metadata and nested notes", (t) => {
  const v = fixture(t, "# Tasks\n## Later\n- [ ] Plan trip ➕ 2024-02-25\n  - [ ] Find map\n");
  assert.equal(editTask(v, "Plan trip", {
    text: "Plan Kyoto", priority: "high", due: "2028-02-29", bucket: "waiting",
  }), true);
  assert.equal(completeTask(v, "Plan trip"), false);
  assert.equal(completeTask(v, "Plan Kyoto"), true);
  assert.equal(listTasks(v).length, 0);
  const [done] = listCompleted(v);
  assert.equal(done.completed, dateStamp());
  assert.equal(restoreTask(v, done.id), true);
  assert.equal(restoreTask(v, done.id), false);
  assert.deepEqual(listCompleted(v), []);
  const [task] = listTasks(v);
  assert.equal(task.bucket, "waiting");
  assert.equal(task.added, "2024-02-25");
  assert.equal(task.due, "2028-02-29");
  assert.equal(task.priority, "high");
  assert.match(read(v), /  - \[ \] Find map/);
  assert.equal(editTask(v, task.text, { bucket: null, due: null }), true);
  assert.equal(listTasks(v)[0].due, null);
  assert.equal(listTasks(v)[0].bucket, "top5");
});

test("both unarchived checked boxes and legacy archive rows can be restored", (t) => {
  const v = fixture(t, "- [X] Finished by hand\n");
  fs.mkdirSync(v.p("archive"));
  fs.writeFileSync(v.p("archive", "done-tasks.md"),
    "# Done\n- [x] Repeat ✅ 2026-03-02\n- [x] Repeat ✅ 2026-03-02");
  const [manual, last, first] = listCompleted(v);
  assert.notEqual(last.id, first.id);
  restoreTask(v, manual.id);
  restoreTask(v, last.id);
  assert.throws(() => restoreTask(v, first.id), RangeError);
  assert.equal(listCompleted(v)[0].id, first.id);
  assert.deepEqual(listTasks(v).map((x) => x.text), ["Finished by hand", "Repeat"]);
});

test("manual prose, comments and checked tasks survive reranking. Cleanup archives only checked boxes", (t) => {
  const v = fixture(t, [
    "# My list", "## Top 5", "<!--", "- [ ] Example", "-->", "## Later",
    "- [ ] Call ➕ 2020-03-01", "- [x] Write 📅 2020-03-05 ✅ 2020-03-03",
    "  Keep these notes", "~~~", "## Waiting", "- [ ] Demo", "~~~", "P.S. Don't forget the lists.",
  ].join("\r\n"));
  addTask(v, { cleaned: "Read", bucket: "waiting" });
  assert.match(read(v), /- \[x\] Write/);
  assert.equal(listCompleted(v).length, 1);
  assert.deepEqual(listTasks(v).map((x) => x.text), ["Call", "Read"]);
  assert.deepEqual(cleanup(v), { archived: 1, stale: ["Call"] });
  assert.equal(listCompleted(v)[0].completed, "2020-03-03");
  assert.doesNotMatch(read(v), /Write/);
  assert.match(read(v), /~~~\r\n## Waiting\r\n- \[ \] Demo\r\n~~~\r\nP.S./);
  assert.match(read(v), /<!--\r\n- \[ \] Example\r\n-->/);
  assert.equal(cleanup(v).archived, 0);
  restoreTask(v, listCompleted(v)[0].id);
  assert.match(read(v), /Write 📅 2020-03-05\r\n  Keep these notes/);
});

test("invalid inputs do not mutate the file", (t) => {
  const v = fixture(t, "- [ ] Plan\n- [ ] Swim\n");
  const before = read(v);
  for (const patch of [
    { text: "" }, { text: "Swim" }, { due: "2026-02-30" }, { due: "today" }, { due: 10 },
    { priority: "urgent" }, { bucket: [] }, { text: "Inject 📅 2026-03-12" },
  ]) assert.throws(() => editTask(v, "Plan", patch), RangeError);
  assert.throws(() => addTask(v, { cleaned: false }), RangeError);
  assert.equal(read(v), before);
  addTask(v, { cleaned: "Cook\n- [ ] Unexpected" });
  assert.equal(listTasks(v).length, 3);
});
