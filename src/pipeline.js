import { classify, modelStatus } from "./llm.js";
import { getCalendar, eventRange } from "./gcal.js";
import { addTask } from "./tasks.js";
import { logCorrection, logClarification } from "./memory.js";

/** io.ask returns an answer or null when the user chooses the inbox. */
export async function processMessage(message, { vault, cfg, io, mode = "Auto" }) {
  vault.capture(message);
  const rules = vault.readRules();
  const vaultIndex = vault.index();
  const qa = [];
  const ask = (question) => vault.guard(() => io.ask(question));
  const classifyMessage = () => classify({ message, mode, rules, vaultIndex, cfg, qa });

  function finish(summary, lines) {
    vault.commit(`synapse: ${summary}`);
    for (const line of lines) io.say(line);
    return lines;
  }

  let items;
  for (let round = 0; ; round++) {
    try {
      const request = modelStatus(cfg).mode === "openai" ? vault.guard(classifyMessage) : classifyMessage();
      ({ items } = await request);
      if (!items?.length) throw new Error("Missing classification.");
    } catch (error) {
      vault.appendInbox("Filing failed", message);
      const reason = error.publicMessage || "Couldn’t organize this capture.";
      return finish("saved a capture to inbox", [`${reason} Saved the original to your inbox.`]);
    }
    const pending = items.filter((item) => needsAnswer(item, cfg));
    if (!pending.length || round >= (cfg.maxClarifyRounds ?? 2)) break;
    for (const item of pending) {
      const q = item.question || `How should I file “${short(item.raw)}”?`;
      const a = await ask(q);
      if (!a?.trim()) {
        vault.appendInbox("Needs clarification", message);
        return finish("saved a capture to inbox", ["Saved to your inbox for later."]);
      }
      qa.push({ q, a });
      logClarification(vault, { q, a });
    }
  }

  const calendar = getCalendar(cfg, vault);
  const confirmations = [];
  for (const item of items) {
    if (needsAnswer(item, cfg)) {
      vault.appendInbox("Needs clarification", item.raw);
      confirmations.push(`Saved “${short(item.raw)}” to your inbox for clarification.`);
      continue;
    }
    switch (item.type) {
      case "thought": {
        const links = (item.links || []).slice(0, cfg.maxLinks);
        vault.writeThought({ ...item, links });
        const linked = links.length ? ` · ${links.length} link${links.length > 1 ? "s" : ""}` : "";
        confirmations.push(`Saved “${short(item.title)}” to Thoughts${linked}.`);
        break;
      }
      case "task": {
        try {
          confirmations.push(await fileTask(item, { vault, calendar, ask }));
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
          vault.appendInbox("Task needs review", item.raw);
          confirmations.push("Saved this task to your inbox. Check its title and due date.");
        }
        break;
      }
      case "note": {
        const topic = item.topic || "General";
        vault.appendTopicNote({ topic, cleaned: item.cleaned });
        confirmations.push(`Added a note to “${short(topic.replace(/[-_]/g, " "))}”.`);
        break;
      }
      case "event":
        confirmations.push(await fileEvent(item, { vault, calendar, ask }));
        break;
      case "correction":
        logCorrection(vault, item.cleaned || item.raw);
        confirmations.push("Saved your correction for the next review.");
        break;
      default:
        vault.appendInbox("Needs review", item.raw);
        confirmations.push("Saved an unrecognized item to your inbox.");
    }
  }

  const counts = {};
  for (const item of items) counts[item.type] = (counts[item.type] || 0) + 1;
  const summary = Object.entries(counts).map(([type, n]) => `${n} ${type}${n > 1 ? "s" : ""}`);
  return finish(`filed ${summary.join(", ")}`, confirmations);
}

function needsAnswer(item, cfg) {
  return item.question || item.type === "unclear" || !Number.isFinite(item.confidence) ||
    item.confidence < (cfg.confidenceThreshold ?? 0.8);
}

function short(value) {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > 70 ? text.slice(0, 69) + "…" : text;
}

async function confirm(ask, question) {
  const answer = await ask(`${question} (y/n)`);
  return /^(?:yes|y)$/i.test(answer?.trim() || "");
}

async function fileTask(item, { vault, calendar, ask }) {
  const { due = null, priority = "normal", bucket = null } = item.task || {};
  const result = addTask(vault, { cleaned: item.cleaned, due, priority, bucket });
  if (result.duplicate) return `“${short(result.existing)}” is already on your task list.`;

  const label = result.bucket === "waiting" ? "Waiting" : "Tasks";
  const saved = `Added “${short(item.cleaned)}” to ${label}${due ? `, due ${due}` : ""}.`;
  // The local agenda is derived from open tasks. A live calendar entry is
  // a separate external action that Git undo cannot retract.
  if (!due || calendar.source !== "google") return saved;
  const title = `Due: ${item.cleaned}`;
  if (!await confirm(ask, `Also add “${title}” to Google Calendar on ${due} as an all-day event?`)) {
    return saved;
  }
  try {
    const result = await calendar.create({ title, date: due, time: null });
    return `${saved} Added the deadline to Google Calendar.${result.warning ? " " + result.warning : ""}`;
  } catch {
    return `${saved} Couldn’t verify the deadline on Google Calendar.`;
  }
}

async function fileEvent(item, { vault, calendar, ask }) {
  const { date, time, durationMin, location, attendees = [] } = item.event || {};
  const title = item.title?.trim();
  const event = { title, date, time, durationMin: durationMin ?? 60, location, attendees };
  const park = (label, reason) => {
    // Keep clarified dates and times visible while preserving the original
    // words as an editable capture for a later retry.
    const when = date && time ? ` · ${date} ${time}` : "";
    vault.appendInbox(label + when, item.raw);
    return `${reason} Saved to your inbox.`;
  };
  if (!date || !time || !title) return park("Incomplete event", "This event needs more details.");

  let interval;
  let booking;
  try {
    interval = eventRange(event);
  } catch {
    return park("Invalid event time", "Check the event’s date, local time and duration.");
  }
  const google = calendar.source === "google";
  try {
    const conflicts = () => calendar.conflicts(interval.start, interval.end);
    const overlaps = await (google ? vault.guard(conflicts) : conflicts());
    if (google || overlaps.length) {
      const conflict = overlaps.length ? `This overlaps “${short(overlaps[0])}”. ` : "";
      const target = google ? "Google Calendar" : "your local agenda";
      const place = location ? ` at ${location}` : "";
      const guests = google && attendees.length ? ` Guests may be notified — ${attendees.join(", ")}.` : "";
      const question = `${conflict}Add “${title}”${place} to ${target} on ${date} at ${time} for ${event.durationMin} min?${guests}`;
      if (!await confirm(ask, question)) {
        return park(overlaps.length ? "Calendar conflict" : "Booking declined", "Skipped the booking.");
      }
    }
    booking = await calendar.create(event);
  } catch {
    return park("Calendar unavailable", "Couldn’t verify this booking. Check your calendar before retrying.");
  }
  const destination = google ? "Google Calendar" : "your local agenda";
  const guests = !google && attendees.length ? " No invitations were sent." : "";
  const warning = booking.warning ? " " + booking.warning : "";
  return `Added “${short(title)}” to ${destination} for ${date} at ${time} (${event.durationMin} min).${guests}${warning}`;
}
