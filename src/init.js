#!/usr/bin/env node
// Copies vault-template/ to your private vault path and git-inits it.
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "./config.js";
import { Vault } from "./vault.js";

const cfg = loadConfig();
const template = path.join(cfg.repoRoot, "vault-template");

if (!fs.existsSync(template)) {
  console.error(`vault-template/ not found in ${cfg.repoRoot}`);
  process.exit(1);
}
if (fs.existsSync(cfg.vaultPath) && fs.realpathSync(cfg.vaultPath) === fs.realpathSync(template)) {
  console.error("Choose a private directory for SYNAPSE_VAULT. The template is part of the public app.");
  process.exit(1);
}
if (fs.existsSync(path.join(cfg.vaultPath, "memory", "agent-rules.md"))) {
  new Vault(cfg.vaultPath).ensureRepo();
  console.log(`Using existing vault at ${cfg.vaultPath}.`);
  process.exit(0);
}
if (fs.existsSync(cfg.vaultPath) &&
    (!fs.statSync(cfg.vaultPath).isDirectory() || fs.readdirSync(cfg.vaultPath).length)) {
  console.error("Choose an empty directory for SYNAPSE_VAULT. Existing files were left untouched.");
  process.exit(1);
}

fs.cpSync(template, cfg.vaultPath, { recursive: true });
new Vault(cfg.vaultPath).ensureRepo();
console.log(`✓ Vault created at ${cfg.vaultPath} (own git repo, keep it private)`);
console.log("  Run npm run ui to open Synapse. You can also open the vault in Obsidian.");
