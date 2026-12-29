import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

test("fresh CLI workspace supports local filing, agenda, undo, review and cleanup", t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-cli-"));
  t.after(() => fs.rmSync(cwd, { force: true, recursive: true }));
  fs.cpSync(new URL("../vault-template/", import.meta.url), path.join(cwd, "vault-template"), { recursive: true });
  const run = (file, ...args) => execFileSync(process.execPath, [
    fileURLToPath(new URL("../src/" + file + ".js", import.meta.url)), ...args,
  ], { cwd, env: { PATH: process.env.PATH, HOME: cwd }, encoding: "utf8", timeout: 8000 });
  assert.match(run("init"), /Vault created/);
  const cli = command => run("index", command);
  assert.match(cli("tasks"), /No open/);
  assert.match(cli("Task: Send the slides by today"), /Added/);
  assert.match(cli("Event: Workshop today at 2pm for 30 minutes"), /14:00/);
  assert.match(cli("agenda"), /Workshop/);
  assert.match(cli("brief"), /Send the slides/);
  assert.match(cli("undo"), /Reverted/);
  assert.doesNotMatch(cli("agenda"), /Workshop/);
  assert.match(cli("Actually, call these notes research"), /correction/);
  assert.match(cli("review"), /Learned/);
  assert.match(cli("cleanup"), /Archived 0/);
  assert.match(cli("tasks"), /Send the slides/);
});
