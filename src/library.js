import fs from "node:fs";
import { createHash } from "node:crypto";
import { slugify } from "./vault.js";

function readEntry(vault, { name, isHub, dir }) {
  const file = vault.p(dir, name + ".md");
  const source = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const front = source.match(/^---\n([\s\S]*?)\n---\n/);
  const meta = front?.[1] || "";
  const text = source.slice(front?.[0].length || 0).trim();
  const start = text.indexOf("## Raw\n");
  const middle = text.indexOf("\n## Cleaned\n");
  const end = text.lastIndexOf("\n## Links\n");
  const generated = dir === "thoughts" && start >= 0 && middle > start;
  const raw = generated ? text.slice(start + 7, middle).trim() : "";
  const cleaned = generated ? text.slice(middle + 12, end > middle ? end : undefined).trim()
    : text.replace(/^# .*\n?/, "").replace(/<!--[\s\S]*?-->/g, "").trim();
  const links = [...new Set([...text.matchAll(/\[\[([^\]\n]+)\]\]/g)].map(m => m[1].split(/[|#]/)[0].trim()).filter(Boolean))];
  const tags = (meta.match(/^tags: *\[(.*)\]/m)?.[1] || "").split(",")
    .map(t => t.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
  let titleField = meta.match(/^title: (.+)$/m)?.[1];
  if (titleField?.startsWith('"')) {
    try { titleField = JSON.parse(titleField); } catch { /* Handwritten YAML. */ }
  }
  const title = titleField || text.match(/^# (.+)/)?.[1] ||
    name.replace(/^\d{4}-\d{2}-\d{2}-/, "").replace(/[-_]/g, " ").replace(/^./u, c => c.toUpperCase());
  const modified = fs.statSync(file).mtimeMs;
  const date = meta.match(/^date: (\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?)/m)?.[1] || "";
  return { name, title, raw, cleaned, links, tags, date, modified,
    type: dir === "thoughts" ? "thought" : isHub ? "hub" : "note" };
}

export function library(vault) {
  const entries = vault.index().map(entry => readEntry(vault, entry));
  const names = new Map(entries.map(e => [e.name.toLowerCase(), e.name]));
  const nodes = new Map(entries.map(({ name, type, title }) => [name, { id: name, type, title }]));
  const edges = new Map();
  for (const entry of entries) {
    entry.links = [...new Set(entry.links.map(link => {
      const file = link.split("/").pop().replace(/\.md$/i, "");
      return names.get(file.toLowerCase()) || names.get(slugify(file)) || file;
    }))];
    for (const target of entry.links) {
      if (target === entry.name) continue;
      if (!nodes.has(target)) nodes.set(target, { id: target, type: "reference", title: target });
      const key = JSON.stringify([target, entry.name].sort());
      edges.set(key, { source: entry.name, target });
    }
  }
  const time = e => e.date ? Date.parse(e.date.replace(" ", "T")) : e.modified;
  entries.sort((a, b) => time(b) - time(a) || b.modified - a.modified);
  return { entries, graph: { nodes: [...nodes.values()], edges: [...edges.values()] } };
}

// Keep the original Markdown bytes for every other item, including multiline captures.
export function readInbox(vault, resolveId) {
  const file = vault.p("inbox.md");
  if (!fs.existsSync(file)) return resolveId ? false : [];
  const source = fs.readFileSync(file, "utf8");
  const items = [];
  const pattern = /^- \*\*\[([^\n]*?)\]\*\* ((?:(?!^- \*\*\[)[\s\S])*?) _\(captured (\d{4}-\d{2}-\d{2} \d{2}:\d{2})\)_\r?$/gm;
  const occurrences = new Map();
  for (const match of source.matchAll(pattern)) {
    const [line, label, text, date] = match;
    const index = occurrences.get(line) || 0;
    occurrences.set(line, index + 1);
    const id = createHash("sha256").update(index + ":" + line).digest("hex").slice(0, 24);
    if (resolveId === id) {
      fs.writeFileSync(file, source.slice(0, match.index) + source.slice(match.index + line.length));
      return true;
    }
    items.push({ id, label, text, date });
  }
  return resolveId ? false : items.reverse();
}
