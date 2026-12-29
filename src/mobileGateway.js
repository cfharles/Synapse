// One owner's optional, stateless GPT relay. This process has no desktop
// server routes and never opens a vault, .env, Google token or other files.
import http from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import { classify, modelStatus } from "./llm.js";

const MAX_INPUT = 96 * 1024;
const MAX_OUTPUT = 96 * 1024;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const modes = new Set(["Auto", "Thought", "Task", "Note", "Event"]);

export function generateMobileToken() {
  let token;
  do { token = randomBytes(32).toString("base64url"); } while (!validToken(token));
  return token;
}

function validToken(token) {
  return typeof token === "string" && tokenPattern.test(token) &&
    new Set(token).size >= 12 && !/^sk-/i.test(token);
}

function configuration() {
  const token = process.env.SYNAPSE_MOBILE_TOKEN;
  const model = process.env.OPENAI_MODEL?.trim() || "gpt-6.3-astra";
  if (!validToken(token) || token === process.env.OPENAI_API_KEY?.trim()) {
    throw new Error("Generate and set a dedicated SYNAPSE_MOBILE_TOKEN.");
  }
  if (!/^gpt-[A-Za-z0-9._-]{1,90}$/.test(model)) throw new Error("Set a valid OPENAI_MODEL.");
  if (modelStatus({ model }).mode !== "openai") {
    throw new Error("Set OPENAI_API_KEY on the gateway and disable mock mode.");
  }
  return { token: Buffer.from(token), model };
}

function authenticated(req, expected) {
  const value = req.headers.authorization;
  if (!value?.startsWith("Bearer ") || req.headersDistinct.authorization.length !== 1) return false;
  const supplied = value.slice(7);
  return tokenPattern.test(supplied) && timingSafeEqual(Buffer.from(supplied), expected);
}

function only(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every(key => keys.includes(key));
}

function nonempty(value, limit) {
  return typeof value === "string" && value.length <= limit && value.trim() && !value.includes("\0");
}

function capture(body) {
  if (!only(body, ["message", "mode", "timeZone", "qa"])) return null;
  const { message, mode = "Auto", timeZone, qa = [] } = body;
  if (!nonempty(message, 8000) || !modes.has(mode) || !nonempty(timeZone, 80) ||
      !/^[A-Za-z][A-Za-z0-9_+./-]*$/.test(timeZone) ||
      !Array.isArray(qa) || qa.length > 6 ||
      !qa.every(entry => only(entry, ["q", "a"]) && nonempty(entry.q, 1000) && nonempty(entry.a, 1000))) {
    return null;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    return null;
  }
  return { message, mode, timeZone, qa };
}

// Rolling limits count every accepted provider attempt, including failures.
// There is only one principal. Never trust a forwarded IP as an identity.
function limits() {
  const attempts = [];
  let active = 0;
  let checks = [];
  let failures = [];
  const minute = 60_000;
  return {
    allowFailedCheck() {
      const now = Date.now();
      failures = failures.filter(time => time > now - minute);
      if (failures.length >= 30) return false;
      failures.push(now);
      return true;
    },
    check() {
      const now = Date.now();
      checks = checks.filter(time => time > now - minute);
      if (checks.length >= 30) return false;
      checks.push(now);
      return true;
    },
    start() {
      const now = Date.now();
      while (attempts.length && attempts[0] <= now - 86_400_000) attempts.shift();
      if (active >= 2 || attempts.length >= 100 || attempts.at(-10) > now - minute) return false;
      attempts.push(now);
      active++;
      return true;
    },
    end() { active--; },
  };
}

async function bodyOf(req) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > MAX_INPUT) return undefined;
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
}

export function createMobileGateway() {
  const { token, model } = configuration();
  const budget = limits();
  const server = http.createServer({
    maxHeaderSize: 8192, headersTimeout: 5000, requestTimeout: 12000,
    keepAliveTimeout: 3000, connectionsCheckingInterval: 1000,
  }, async (req, res) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const fail = (status, error) => {
      if (!req.complete) res.setHeader("Connection", "close");
      if (status === 401) res.setHeader("WWW-Authenticate", "Bearer");
      if (status === 405) res.setHeader("Allow", "POST");
      res.writeHead(status).end(JSON.stringify({ error }));
    };
    const limited = () => fail(429, "Gateway limit reached. Try later or use local filing.");
    // Only the same-host TLS proxy may forward requests. It must overwrite
    // this header, never append or pass through an untrusted client value.
    if (req.socket.remoteAddress !== "127.0.0.1" || req.headers["x-forwarded-proto"] !== "https" ||
        req.headers.origin !== undefined) return fail(403, "Use the private HTTPS connection.");
    if (req.url !== "/v1/check" && req.url !== "/v1/classify") return fail(404, "Not found.");
    if (req.method !== "POST") return fail(405, "Use POST.");
    if (!authenticated(req, token)) {
      if (!budget.allowFailedCheck()) return limited();
      return fail(401, "Check the connection token.");
    }
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers["content-type"] || "") ||
        req.headersDistinct["content-type"]?.length !== 1 || req.headers["content-encoding"]) {
      return fail(415, "Send UTF-8 JSON.");
    }
    if (Number(req.headers["content-length"]) > MAX_INPUT) return fail(413, "Request too large.");
    let body;
    try {
      body = await bodyOf(req);
    } catch {
      return fail(400, "Invalid JSON.");
    }
    if (body === undefined) return fail(413, "Request too large.");
    if (modelStatus({ model }).mode !== "openai") return fail(503, "Gateway unavailable.");
    if (req.url === "/v1/check") {
      if (!only(body, [])) return fail(400, "Send an empty JSON object.");
      if (!budget.check()) return limited();
      return res.end(JSON.stringify({ model }));
    }
    const input = capture(body);
    if (!input) return fail(400, "Check capture size, mode, answers and time zone.");
    if (!budget.start()) return limited();
    try {
      const { message, mode, timeZone, qa } = input;
      const result = await classify({
        message, mode, qa, cfg: { model, timeZone, maxLinks: 4, maxResponseBytes: 512 * 1024 },
      });
      const output = JSON.stringify(result);
      if (result.items.length > 64 || Buffer.byteLength(output) > MAX_OUTPUT) {
        return fail(502, "Split this capture into smaller pieces.");
      }
      res.end(output);
    } catch {
      // Keep requests, model output and upstream error bodies out of logs.
      fail(502, "GPT could not organize this capture. Try local filing.");
    } finally { budget.end(); }
  });
  server.maxConnections = 32;
  server.maxRequestsPerSocket = 40;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "--generate-token") {
    process.stdout.write(generateMobileToken() + "\n");
  } else {
    try {
      const port = Number(process.env.SYNAPSE_MOBILE_PORT || 8379);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid SYNAPSE_MOBILE_PORT.");
      const server = createMobileGateway();
      server.on("error", () => { console.error("Couldn’t start the gateway."); process.exitCode = 1; });
      server.listen(port, "127.0.0.1", () => {
        console.log(`Synapse gateway on 127.0.0.1:${port}. Requires a private HTTPS reverse proxy.`);
      });
    } catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}
