import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { loadConfig } from "./config.js";
import { Vault } from "./vault.js";
import { processMessage } from "./pipeline.js";
import { agendaData, getCalendar } from "./gcal.js";
import { addTask, listTasks, listCompleted, completeTask, editTask, restoreTask } from "./tasks.js";
import { briefing } from "./memory.js";
import { modelStatus } from "./llm.js";
import { library, readInbox } from "./library.js";

const assets = new Map([
  ["/", "index.html"], ["/app.js", "app.js"], ["/icons.js", "icons.js"],
  ["/landscape.js", "landscape.js"], ["/graph.js", "graph.js"],
  ["/style.css", "style.css"], ["/synapse.svg", "synapse.svg"],
]);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(res, code, obj) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

async function body(req) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") {
    throw new RequestError(415, "Expected JSON.");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 128 * 1024) throw new RequestError(413, "Please split this into smaller captures.");
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch { /* handled below */ }
  throw new RequestError(400, "Invalid JSON.");
}

function required(value, maxLength = 24000) {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength || value.includes("\0")) {
    throw new RequestError(400, "Enter a shorter, non-empty value.");
  }
  return value;
}

// Only one filing may mutate a vault at once. A browser refresh can resume a
// question. Closing the tab for 15 minutes parks it rather than locking writes.
function captures(vault, cfg) {
  let session;
  function start(text, mode = "Auto") {
    if (!["Auto","Thought","Task","Note","Event"].includes(mode)) throw new RequestError(400, "Invalid capture type.");
    const current = session = { text, confirmations: [] };
    const next = new Promise(resolve => { current.reply = resolve; });
    const io = {
      say: line => current.confirmations.push(line),
      ask(question) {
        if (current.cancelled) return Promise.resolve(null);
        return new Promise(resolve => {
          const id = current.id = randomUUID();
          current.question = question;
          current.answer = resolve;
          current.timer = setTimeout(() => answer(id, null), 900000);
          current.timer.unref();
          current.reply({ id: current.id, question });
        });
      },
    };
    processMessage(text, { vault, cfg, io, mode }).then(
      () => finish({ confirmations: current.confirmations, done: true, undoId: vault.undoStatus().id }),
      error => {
        console.error("Filing failed:", error.name);
        finish({ error: "Couldn’t finish filing. Check your vault before trying again.", done: true });
      }
    );
    function finish(result) {
      session = undefined;
      current.reply(result);
    }
    return next;
  }
  function answer(id, value) {
    if (!session?.answer || id !== session.id) throw new RequestError(409, "That question has already closed.");
    clearTimeout(session.timer);
    const resolve = session.answer;
    session.question = session.answer = null;
    if (value === null) session.cancelled = true;
    const next = new Promise(reply => { session.reply = reply; });
    resolve(value);
    return next;
  }
  return {
    start, answer,
    active: () => !!session,
    pending: () => session?.question ? { id: session.id, text: session.text, question: session.question } : null,
  };
}

function mutate(route, data, vault) {
  if (route === "/api/undo") return vault.undoLast(required(data.id, 80));
  if (!["/api/task", "/api/task/done", "/api/task/edit", "/api/task/restore", "/api/inbox/resolve"].includes(route)) {
    throw new RequestError(404, "Unknown action.");
  }
  vault.checkpoint();
  let label, ok;
  switch (route) {
    case "/api/task": {
      const result = addTask(vault, {
        cleaned: required(data.text, 500).trim(), priority: data.priority, due: data.due, bucket: data.bucket,
      });
      if (result.duplicate) throw new RequestError(409, "That task is already on your list.");
      label = "added a task";
      ok = true;
      break;
    }
    case "/api/task/done":
      ok = completeTask(vault, required(data.text));
      label = "completed a task";
      break;
    case "/api/task/edit":
      ok = editTask(vault, required(data.original), {
        text: required(data.text, 500).trim(), priority: data.priority, due: data.due, bucket: data.bucket,
      });
      label = "edited a task";
      break;
    case "/api/task/restore":
      ok = restoreTask(vault, required(data.id));
      label = "restored a task";
      break;
    case "/api/inbox/resolve":
      ok = readInbox(vault, required(data.id)) === true;
      label = "resolved an inbox item";
      break;
    default: throw new RequestError(404, "Unknown action.");
  }
  if (!ok) throw new RequestError(409, "This item changed. Refresh and try again.");
  vault.commit("synapse: " + label);
  return { ok };
}

export function createServer(cfg, vault = new Vault(cfg.vaultPath)) {
  const capture = captures(vault, cfg);
  return http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const host = req.headers.host;
      const port = req.socket.localPort;
      if (![ `127.0.0.1:${port}`, `localhost:${port}` ].includes(host) ||
        (req.headers.origin && req.headers.origin !== `http://${host}`)) {
        throw new RequestError(403, "Use the local Synapse address.");
      }
      const { pathname: route } = new URL(req.url, `http://${host}`);
      if (req.method === "GET" && assets.has(route)) {
        const name = assets.get(route);
        const file = fs.readFileSync(path.join(cfg.repoRoot, "ui", name));
        res.writeHead(200, { "content-type": types[path.extname(name)] + "; charset=utf-8" });
        return res.end(file);
      }
      if (req.method === "POST") {
        const data = await body(req);
        if (route === "/api/answer") {
          return json(res, 200, await capture.answer(data.id, data.answer === null ? null : required(data.answer)));
        }
        if (capture.active()) throw new RequestError(409, "Finish the open capture on Today first.");
        if (route === "/api/message") return json(res, 200, await capture.start(required(data.text), data.mode));
        return json(res, 200, mutate(route, data, vault));
      }
      if (req.method !== "GET") throw new RequestError(405, "Method not allowed.");
      switch (route) {
        case "/api/workspace":
          return json(res, 200, {
            ...library(vault), tasks: listTasks(vault), completed: listCompleted(vault),
            inbox: readInbox(vault), undo: vault.undoStatus(),
            ai: modelStatus(cfg), pending: capture.pending(), processing: capture.active() && !capture.pending(),
            demo: !!cfg.demo, name: cfg.displayName || "",
          });
        case "/api/capture": return json(res, 200, { processing: capture.active() && !capture.pending() });
        case "/api/thoughts": return json(res, 200, library(vault).entries.filter(e => e.type === "thought"));
        case "/api/graph": return json(res, 200, library(vault).graph);
        case "/api/tasks": return json(res, 200, listTasks(vault));
        case "/api/agenda": return json(res, 200, await agendaData(cfg, vault));
        case "/api/brief": return json(res, 200, { text: await briefing(vault, cfg, getCalendar(cfg, vault)) });
        default: throw new RequestError(404, "Not found.");
      }
    } catch (error) {
      if (error instanceof RequestError || error instanceof RangeError) {
        return json(res, error.status || 400, { error: error.message });
      }
      console.error("Synapse request failed:", error.name, error.code || "");
      return json(res, 500, { error: "Couldn’t complete that request. Check the vault and server." });
    }
  });
}

export function listen(cfg) {
  const port = Number(process.env.SYNAPSE_PORT || (cfg.demo ? 8378 : 8377));
  const server = createServer(cfg);
  server.listen(port, "127.0.0.1", () => {
    console.log(`Synapse${cfg.demo ? " demo" : ""} → http://127.0.0.1:${server.address().port}`);
    console.log(`Vault → ${cfg.vaultPath}`);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { listen(loadConfig()); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
