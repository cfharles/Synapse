import { icon } from "./icons.js";
import { landscape } from "./landscape.js";
import { drawGraph } from "./graph.js";

const $ = selector => document.querySelector(selector);
const dialog = $("#dialog");
const draft = $("#draft");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[c]);
const pages = {
  today: ["Today", "Sun"], inbox: ["Inbox", "Inbox"], tasks: ["Tasks", "CircleCheck"],
  calendar: ["Calendar", "CalendarDays"], thoughts: ["Thoughts", "Lightbulb"],
  notes: ["Notes", "NotebookText"], graph: ["Graph", "Waypoints"],
};
const modes = {
  Auto: ["Sparkles", "What’s on your mind?"],
  Thought: ["Lightbulb", "An idea you want to keep…"],
  Task: ["CircleCheck", "What do you need to do?"],
  Note: ["NotebookText", "A detail to remember…"],
  Event: ["CalendarDays", "What’s happening, and when?"],
};
const examples = {
  Thought: "Long walks make space for better ideas. #creativity",
  Task: "Send the project brief by tomorrow",
  Note: "The studio is on the third floor",
  Event: "Coffee with Jules tomorrow at 10am",
};
let data, agenda, graphCleanup, toastTimer, savedDraft, refreshId = 0;
let dayOffset = 0, filter = "Open", tag = "", mode = "Auto", busy = false, pending = null;
const route = () => Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : "today";
const now = () => new Date();
function day(offset = 0) {
  const d = now();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d;
}
function stamp(d) {
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, "0")).join("-");
}
const fmt = (d, options) => d.toLocaleDateString("en-US", options);
const fullDate = d => fmt(d, { weekday: "long", month: "long", day: "numeric" });
const shortDate = d => fmt(d, { month: "short", day: "numeric" });
function due(date) {
  if (!date) return "";
  if (date === stamp(day())) return "Today";
  if (date === stamp(day(1))) return "Tomorrow";
  const value = new Date(date + "T12:00");
  return value.getFullYear() === now().getFullYear() ? shortDate(value) : fmt(value, { dateStyle: "medium" });
}
function relative(entry) {
  const date = entry.date ? new Date(entry.date.replace(" ", "T")) : new Date(entry.modified);
  const minutes = Math.floor((Date.now() - date) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes + "m ago";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h ago";
  if (stamp(date) === stamp(day(-1))) return "Yesterday";
  return shortDate(date);
}
const prefs = key => "synapse." + (data?.demo ? "demo." : "") + key;
const read = (key, fallback = "") => {
  try { return JSON.parse(localStorage.getItem(prefs(key))) ?? fallback; } catch { return fallback; }
};
function save(key, value) {
  try { localStorage.setItem(prefs(key), JSON.stringify(value)); }
  catch { notify("Browser storage isn’t available."); }
}
const name = () => read("name", data.name);
const pins = () => read("pins", data.demo ? ["studio-journal", "kyoto-itinerary", "reading-list"] : []);
const entryByName = id => data.entries.find(e => e.name === id);
const action = (id, value = "") => `data-action="${id}" data-value="${esc(value)}"`;
const tool = (id, glyph, label, value = "") =>
  `<button type="button" class="icon" ${action(id, value)} aria-label="${esc(label)}" title="${esc(label)}">${icon(glyph)}</button>`;
const heading = (title, href, glyph) => `<div class="section-title"><h2>${glyph ? icon(glyph, 20) : ""}${title}</h2>
  <a href="#${href}" aria-label="View all ${pages[href][0].toLowerCase()}">View all ${icon("ArrowRight", 15)}</a></div>`;
function notify(message) {
  const toast = $("#toast");
  toast.hidden = false;
  toast.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4000);
}
async function api(url, payload) {
  const response = await fetch("/api/" + url, payload === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok || result.error && !result.events) throw new Error(result.error || "Request failed.");
  return result;
}
function setTheme() {
  const theme = read("theme", "light");
  document.documentElement.dataset.theme = theme === "system" ?
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : theme;
  drawSky();
}
function drawSky() {
  landscape($("#vista"), document.documentElement.dataset.theme === "dark");
}
function sidebar() {
  const page = route();
  const nav = key => {
    const [label, glyph] = pages[key];
    const count = key === "tasks" ? data.tasks.length : key === "inbox" ? data.inbox.length : 0;
    return `<a href="#${key}" ${key === page ? 'aria-current="page"' : ""}>${icon(glyph, 19)}${label}${count ? `<span class="count">${count}</span>` : ""}</a>`;
  };
  const saved = pins().map(entryByName).filter(Boolean);
  $("#sidebar").innerHTML = `<div class="brand"><a href="#today"><img src="/synapse.svg" width="32" height="32" alt="">Synapse</a>
      ${tool("sidebar", "PanelLeft", "Close sidebar")}</div>
    <button class="search" data-action="search">${icon("Search", 17)}Search <kbd>⌘ K</kbd></button>
    <nav>${["today","inbox","tasks","calendar"].map(nav).join("")}
      <h3>Library</h3>${["thoughts","notes","graph"].map(nav).join("")}
      ${saved.length ? `<h3>Pinned</h3>${saved.map(e =>
        `<button ${action("entry", e.name)}>${icon("Pin", 16)}<span class="clip">${esc(e.title)}</span></button>`).join("")}` : ""}
    </nav>
    <div class="side-bottom">
      <button data-action="undo" title="${esc(data.undo.reason || "Undo last action")}" ${data.undo.ok && !pending ? "" : "disabled"}>${icon("Undo2", 17)} Undo last action</button>
      <button data-action="settings" class="profile">
        <span class="avatar">${esc((name() || "S")[0].toUpperCase())}</span>
        <span class="clip"><strong>${esc(name() || "My workspace")}</strong>
          <small><i></i>${data.demo ? "Demo workspace" : data.ai.mode === "openai" ? "GPT enabled" : "Local mode"}</small>
        </span>${icon("Settings", 18)}
      </button>
    </div>`;
}
function header() {
  const page = route();
  const today = page === "today";
  const hour = now().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const descriptions = {
    tasks: "Ranked by priority and due date", inbox: "Captures that need a second look",
    thoughts: "Ideas, original words and connections", notes: "Topic notes and collections",
    graph: `${data.graph.nodes.length} nodes · ${data.graph.edges.length} connections`,
    calendar: `${shortDate(day())} – ${shortDate(day(6))} · ${agenda?.source === "google" ? "Google Calendar" : "Local agenda"}`,
  };
  const title = today ? greeting + (name() ? ", " + name() : "") : pages[page][0];
  const button = today ? `<button class="glass" data-action="brief" aria-label="Daily brief">${icon("BookOpen", 17)}Daily brief</button>` :
    page === "tasks" ? `<button class="primary" data-action="addTask">${icon("Plus")}Add task</button>` :
    `<button class="primary" ${action("start", ({thoughts:"Thought",notes:"Note",calendar:"Event"})[page] || "Auto")}>${icon("Plus")}Capture</button>`;
  $("#header").innerHTML = `<div class="mobile-bar">${tool("sidebar","Menu","Open sidebar")}
      <a href="#today"><img src="/synapse.svg" width="24" height="24" alt="">Synapse</a>${tool("search", "Search", "Search workspace")}</div>
    <div class="heading"><div>${today ? `<p>${fullDate(day())}</p>` : ""}
      <h1>${esc(title)}</h1>${today ? "" : `<p>${esc(descriptions[page])}</p>`}</div>${button}</div>`;
  document.title = pages[page][0] + " · Synapse";
  document.body.dataset.page = page;
  $("#composer").hidden = !today;
  $("#feedback").hidden = !today;
}
function composer() {
  const saving = busy || data?.processing;
  $("#mode").innerHTML = icon(modes[mode][0], 16) + (mode === "Auto" ? "Auto-sort" : mode) + icon("ChevronDown", 14);
  $("#mode").disabled = !!pending || saving;
  $("#modes").innerHTML = Object.entries(modes).map(([key, [glyph]]) =>
    `<button ${action("setMode", key)}>${icon(glyph,16)}${key === "Auto" ? "Auto-sort" : key}${key === mode ? icon("Check",16) : ""}</button>`).join("");
  const question = pending?.question || "";
  const choice = question.endsWith("(y/n)");
  $("#examples").hidden = !!pending;
  $("#question").innerHTML = pending ? `<p>${esc(pending.text)}</p><strong>${esc(question.replace(/ \(y\/n\)$/, ""))}</strong>
    <div>${choice ? '<button data-action="yes" class="primary">Yes</button><button data-action="no" class="secondary">No</button>' :
      '<button data-action="park" class="subtle">Save to inbox for later</button>'}</div>` : "";
  for (const button of $("#question").querySelectorAll("button")) button.disabled = saving;
  draft.placeholder = pending ? "Your answer…" : modes[mode][1];
  draft.disabled = saving;
  draft.hidden = choice;
  $(".tools").hidden = choice;
  $("#capture").disabled = saving;
  $("#capture").innerHTML = saving ? `${icon("LoaderCircle",16)} Saving…` :
    `${pending ? "Answer" : "Capture"} ${icon("CornerDownLeft", 15)}`;
  fitDraft();
}
function fitDraft() {
  draft.style.height = "auto";
  draft.style.height = Math.min(draft.scrollHeight + 2, 220) + "px";
}
function feedback(lines = [], error = false, undoId) {
  $("#feedback").innerHTML = lines.length ? `<div class="receipt ${error ? "error" : ""}">${icon(error ? "TriangleAlert" : "Check")}
    <span>${lines.map(esc).join("<br>")}</span>${!error && undoId && undoId === data.undo.id ? `<button ${action("undo",undoId)}>Undo</button>` : ""}
    ${tool("dismiss", "X", "Dismiss")}</div>` : "";
}
async function capture(answer = draft.value) {
  if (busy || data?.processing || !data) return;
  if (answer !== null && !answer.trim()) return draft.focus();
  busy = true;
  feedback();
  composer();
  const text = pending?.text ?? answer;
  try {
    const result = await api(pending ? "answer" : "message", pending ? { id: pending.id, answer } : { text, mode });
    pending = result.question ? { ...result, text } : null;
    draft.value = "";
    mode = "Auto";
    if (pending) {
      render();
    } else {
      await refresh();
      feedback(result.confirmations, false, result.undoId);
      if (route() !== "today") notify(result.confirmations.join(" "));
    }
  } catch (error) {
    feedback([error.message], true);
    await refresh();
  } finally {
    busy = false;
    composer();
    if (route() === "today" && !draft.hidden) draft.focus({ preventScroll: true });
  }
}
function taskRows(tasks) {
  return tasks.map(t => {
    const index = data.tasks.indexOf(t);
    const date = t.due && !t.done ? `<span class="due ${t.due < stamp(day()) ? "late" : t.due === stamp(day()) ? "now" : ""}">${icon("Calendar", 14)}${esc(due(t.due))}</span>` : "";
    const flag = t.priority !== "normal" ? `<span class="flag ${t.priority}" title="${t.priority} priority">${icon("Flag", 15)}</span>` : "";
    return t.done ? `<div class="task completed">${icon("CircleCheck")}<span>${esc(t.text)}</span>
      <button class="subtle" ${action("restore", t.id)}>${icon("RotateCcw",15)} Restore</button></div>` :
      `<div class="task"><button class="check" ${action("done", index)} aria-label="Complete ${esc(t.text)}">${icon("Check",14)}</button>
        <button class="edit" ${action("edit",index)}><span>${esc(t.text)}</span>${flag}${date}</button></div>`;
  }).join("");
}
function tasksPage() {
  const group = filter === "Completed" ? data.completed :
    data.tasks.filter(t => (t.bucket === "waiting") === (filter === "Waiting"));
  const list = filter === "Open" ? [["top5","Top 5"],["week","This week"],["later","Later"]].map(([key, label]) => {
    const rows = group.filter(t => t.bucket === key);
    return rows.length ? `<h3>${label}</h3>${taskRows(rows)}` : "";
  }).join("") : taskRows(group);
  return `<section class="page-list"><div class="filters">${["Open","Waiting","Completed"].map(key =>
    `<button ${action("filter",key)} aria-pressed="${filter === key}">${key}</button>`).join("")}</div>
    ${list || `<p class="empty">No ${filter.toLowerCase()} tasks.</p>`}</section>`;
}
function entries(rows) {
  return rows.map((e, i) => `<button class="entry" ${action("entry", e.name)}>
    <span class="tile tone-${i % 4}">${icon(e.type === "thought" ? "Lightbulb" : e.type === "hub" ? "Layers" : "FileText", 19)}</span>
    <span class="entry-info"><strong class="clip">${esc(e.title)}</strong>
      <span class="clip">${esc(e.cleaned.replace(/[#*_]|\[\[|\]\]/g,"").trim() || e.name)}</span></span>
    <time>${esc(relative(e))}</time></button>`).join("");
}
function libraryPage(list) {
  const tags = [...new Set(list.flatMap(e => e.tags))];
  const shown = tag ? list.filter(e => e.tags.includes(tag)) : list;
  return `<section class="page-list">${tags.length ? `<div class="filters wrap">
    ${["", ...tags].map(t => `<button ${action("tag", t)} aria-pressed="${t === tag}">${t ? "#" + esc(t) : "All"}</button>`).join("")}</div>` : ""}
    ${entries(shown) || '<p class="empty">Capture something to start your collection.</p>'}</section>`;
}
function inboxPage() {
  return `<section class="page-list">${data.inbox.map((item, index) => `<article class="inbox" tabindex="-1" id="inbox-${index}">
    <small>${esc(item.label)} · ${esc(item.date)}</small><p>${esc(item.text)}</p>
    <div><button class="secondary" ${action("retry", index)}>${icon("PenLine",15)} Edit &amp; capture</button>
      <button class="subtle" ${action("resolve",item.id)}>${icon("Check",15)} Mark resolved</button></div>
    </article>`).join("") || '<p class="empty">You’re all caught up. Unresolved captures will appear here.</p>'}</section>`;
}

function week() {
  return `<div class="week">${Array.from({ length: 7 }, (_, i) => {
    const d = day(i);
    const marked = agenda?.events.some(e => e.date === stamp(d));
    return `<button ${action("day", i)} aria-pressed="${dayOffset === i}" aria-label="${fullDate(d)}">
      ${fmt(d, { weekday:"short" }).slice(0, 1)}<b>${d.getDate()}</b>${marked ? "<i></i>" : ""}</button>`;
  }).join("")}</div>`;
}
function clock(time) {
  const [hour, min] = time.split(":").map(Number);
  return `${hour % 12 || 12}:${String(min).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}
function agendaView(compact) {
  if (!agenda) return '<p class="empty">Loading your week…</p>';
  const list = agenda.events.filter(e => e.date === stamp(day(dayOffset)));
  const events = list.filter(e => e.time);
  const ended = e => new Date(e.date + "T" + e.time).getTime() + e.durationMin * 60000 < Date.now();
  // Avoid repeating deadlines that are already visible in Priority tasks.
  const visible = compact ? data.tasks.filter(t => t.bucket !== "waiting").slice(0, 4) : [];
  const allDay = list.filter(e => !e.time && !visible.some(t => t.due === e.date && e.title === "Due: " + t.text));
  return `${week()}${agenda.error ? `<p class="error">${esc(agenda.error)}</p>` : ""}
  ${compact ? "" : `<h2>${fullDate(day(dayOffset))}</h2>`}
  ${allDay.length ? `<div class="deadlines">${allDay.map(e => `<button ${action("event",agenda.events.indexOf(e))}>
    ${icon("Calendar", 14)}<span class="clip">${esc(e.title)}</span></button>`).join("")}</div>` : ""}
  ${events.map((event,i) => `<button class="event${ended(event) ? " ended" : ""}" ${action("event",agenda.events.indexOf(event))}>
    <time>${clock(event.time)}</time><span class="bar tone-${i % 4}"></span>
    <strong class="clip">${esc(event.title)}</strong>
    ${event.durationMin ? `<small>${duration(event.durationMin)}</small>` : ""}</button>`).join("")}
  ${events.length || allDay.length || agenda.error ? "" : `<div class="no-events">${icon("Sun",24)} No appointments for ${dayOffset ? fmt(day(dayOffset), {weekday:"long"}) : "today"}.</div>`}
  <button class="add" data-action="schedule">${icon("Plus",16)} Add event</button>`;
}
function duration(n) {
  return [n >= 60 ? Math.floor(n / 60) + "h" : "", n % 60 ? n % 60 + "m" : ""].filter(Boolean).join(" ");
}
function graphBox(compact) {
  if (!data.graph.nodes.length) return '<p class="empty">Capture your first thought to start your graph.</p>';
  return `<div class="network ${compact ? "compact" : ""}"></div>${compact ? "" :
    '<div class="legend"><span>Thought</span><span>Hub</span><span>Note</span><span>Reference</span></div>'}`;
}
function home(thoughts) {
  const focus = data.tasks.filter(t => t.bucket !== "waiting").slice(0, 4);
  return `<div class="dashboard">
    <div class="left-column">
      <section>${heading("Priority tasks", "tasks", "CircleCheck")}
        ${taskRows(focus) || '<p class="empty">No active tasks. Add one with a due date to start planning.</p>'}
        <button data-action="addTask" class="add">${icon("Plus",17)} Add task</button>
      </section>
      <section>${heading("Recent thoughts", "thoughts", "Lightbulb")}
        ${entries(thoughts.slice(0,3)) || '<p class="empty">Your ideas will appear here alongside your original words.</p>'}
      </section>
    </div>
    <div class="right-column">
      <section>${heading("Agenda", "calendar", "CalendarDays")}<div id="agenda">${agendaView(true)}</div></section>
      <section>${heading("Knowledge graph","graph","Waypoints")}${graphBox(true)}</section>
    </div>
  </div>`;
}
function render() {
  if (!data) return;
  graphCleanup?.();
  graphCleanup = null;
  sidebar();
  header();
  composer();
  const thoughts = data.entries.filter(e => e.type === "thought");
  const page = route();
  const views = {
    today: () => home(thoughts), tasks: tasksPage, inbox: inboxPage,
    thoughts: () => libraryPage(thoughts),
    notes: () => libraryPage(data.entries.filter(e => e.type !== "thought")),
    calendar: () => `<section class="page-list" id="agenda">${agendaView(false)}</section>`,
    graph: () => graphBox(false),
  };
  $("#content").innerHTML = (pending && page !== "today" ?
    '<a class="pending" href="#today">Answer the pending question on Today to continue →</a>' : "") + views[page]();
  $("#content").setAttribute("aria-busy","false");
  if ($(".network")) graphCleanup = drawGraph($(".network"), data.graph, entryDialog, page === "today");
}
// Rejoin a capture that was already processing when this tab was loaded.
async function checkProgress(id) {
  while (id === refreshId) {
    await new Promise(resolve => setTimeout(resolve, 750));
    if (id !== refreshId) return;
    try {
      const status = await api("capture");
      if (id === refreshId && !status.processing) return refresh();
    } catch { notify("Reconnecting to Synapse…"); }
  }
}
async function refresh() {
  const id = ++refreshId;
  try {
    const result = await api("workspace");
    if (id !== refreshId) return;
    const init = !data;
    data = result;
    if (pending?.id !== data.pending?.id) {
      // A question from another tab never receives this tab’s unrelated draft.
      if (!pending && draft.value.trim()) savedDraft = { text: draft.value, mode };
      draft.value = "";
      mode = "Auto";
      pending = data.pending;
    }
    if (!pending && !data.processing && savedDraft) {
      draft.value = savedDraft.text;
      mode = savedDraft.mode;
      savedDraft = null;
    }
    const undo = $("#feedback [data-action=undo]");
    if (undo && undo.dataset.value !== data.undo.id) undo.remove();
    if (data.processing) checkProgress(id);
    if (init) {
      document.body.classList.toggle("collapsed", read("collapsed", false));
      setTheme();
    }
    render();
    api("agenda").catch(() => ({ events: [], source: "error", error: "Couldn’t open your agenda." })).then(result => {
      if (id !== refreshId) return;
      agenda = result;
      if (dialog.open && $("#query")) results($("#query").value);
      if ($("#agenda")) $("#agenda").innerHTML = agendaView(route() === "today");
      if (route() === "calendar") header();
    });
  } catch (error) {
    if (!data) {
      $("#composer").hidden = true;
      $("#content").innerHTML = `<p class="error">${esc(error.message)}</p><button class="primary" data-action="refresh">Try again</button>`;
    } else notify("Couldn’t refresh the workspace. Check the server.");
  }
}
function modal(title, content, className = "") {
  dialog.className = className;
  dialog.innerHTML = `<div class="modal-top"><h2 id="modal-title">${esc(title)}</h2>${tool("close","X","Close")}</div>${content}<p role="alert" id="form-error"></p>`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  dialog.querySelector("[autofocus]")?.focus();
}
function taskDialog(t) {
  const choices = ["normal","high","low"];
  modal(t ? "Edit task" : "New task", `<form id="task-form" data-original="${esc(t?.text)}">
    <label>Task<input name="text" value="${esc(t?.text)}" placeholder="What needs doing?" required maxlength="500" autofocus></label>
    <div class="field-pair">
      <label>Due date<input name="due" type="date" value="${esc(t?.due)}"></label>
      <label>Priority<select name="priority">${choices.map(c => `<option value="${c}" ${t?.priority === c ? "selected" : ""}>${c[0].toUpperCase()+c.slice(1)}</option>`).join("")}</select></label>
    </div>
    <label class="inline"><input name="waiting" type="checkbox" ${t?.bucket === "waiting" ? "checked" : ""}>Waiting on someone</label>
    ${agenda?.source === "google" ? "<small>Changes apply to your local task and agenda only.</small>" : ""}
    <footer><button type="button" class="secondary" data-action="close">Cancel</button><button class="primary">${t ? "Save changes" : "Add task"}</button></footer>
  </form>`);
}
function entryDialog(id) {
  const e = entryByName(id);
  const linked = data.graph.edges.flatMap(edge => edge.source === id ? [edge.target] : edge.target === id ? [edge.source] : []);
  const pinned = pins().includes(id);
  const body = e?.cleaned.replace(/^## Thoughts on this theme\s*$/gm, "").replace(/^- \[\[[^\]\n]+\]\]\s*$/gm, "").trim();
  modal(e?.title || id, `${e ? `<div class="detail-info"><small>${esc(e.type)} · ${esc(e.date || shortDate(new Date(e.modified)))}</small>
    <button class="subtle" ${action("pin",id)}>${icon(pinned ? "PinOff" : "Pin",15)} ${pinned ? "Unpin" : "Pin"}</button></div>
    <div class="body-text">${esc(body.replace(/ _\(added [^)]+\)_/g, "").replace(/^- /gm, "• "))}</div>
    ${e.tags.length ? `<div class="tags">${e.tags.map(t => `<span>#${esc(t)}</span>`).join("")}</div>` : ""}
    ${e.raw ? `<details><summary>Original capture</summary><p class="body-text">${esc(e.raw)}</p></details>` : ""}` :
    "<p>This reference doesn’t have a note yet.</p>"}
    ${linked.length ? `<h3>Connections</h3>${linked.map(link => `<button class="linked" ${action("entry",link)}>
      ${icon("Link2",16)}${esc(entryByName(link)?.title || link)}${icon("ChevronRight",15)}</button>`).join("")}` : ""}`);
}
function eventDialog(e) {
  const task = !e.time && data.tasks.find(t => t.due === e.date && "Due: " + t.text === e.title);
  if (task) return taskDialog(task);
  modal(e.title, `<p class="detail-info">${icon("Calendar")} ${fullDate(new Date(e.date+"T12:00"))}</p>
    <p class="detail-info">${icon("Clock")} ${e.time ? clock(e.time) + (e.durationMin ? " · " + duration(e.durationMin) : "") : "All day"}</p>
    ${e.location ? `<p class="detail-info">${icon("MapPin")} ${esc(e.location)}</p>` : ""}`);
}
function settings() {
  const ai = data.ai;
  modal("Workspace settings", `<form id="settings-form">
    <div class="field-pair"><label>First name<input name="name" maxlength="30" value="${esc(name())}" placeholder="Optional"></label>
      <label>Appearance<select name="theme">${["light","dark","system"].map(key =>
        `<option value="${key}" ${read("theme","light") === key ? "selected" : ""}>${key[0].toUpperCase()+key.slice(1)}</option>`).join("")}</select></label></div>
    <h3>Capture</h3>
    <p><strong>${data.demo ? "Demo workspace" : ai.mode === "openai" ? esc(ai.model) : "Local mode"}</strong></p>
    <p>${data.demo ? "Fictional data, kept in a temporary vault. Changes disappear when you stop the demo. No external services are used." :
      ai.mode === "openai" ? "GPT receives your capture, clarification answers, vault rules and note names to organize your entries." :
      "Local rules recognize one item per line. Use Task:, Event:, Note: or Thought: for precise filing."}</p>
    <details><summary>Configure OpenAI</summary><p>In the project’s private <code>.env</code>, set <code>OPENAI_API_KEY</code> and <code>OPENAI_MODEL=${esc(ai.model)}</code>. Restart with <code>npm run ui</code>. The key stays on your server.</p></details>
    <details><summary>Google Calendar</summary><p>${agenda?.source === "google" ? "Connected. Synapse asks before a booking. Subsequent task edits and undo only change the vault." :
       "Your local agenda works offline. To use Google with GPT, follow docs/gcal-setup.md and run node src/index.js auth-gcal."}</p></details>
    <details><summary>Keyboard shortcuts</summary><p>⌘ / Ctrl + K to search · N for capture · Enter to save · Shift + Enter for a new line · Escape to close.</p></details>
    <footer><button class="primary">Save settings</button></footer></form>`);
}
function search() {
  modal("Search workspace", `<input type="search" aria-label="Search" id="query" placeholder="Search thoughts, notes, tasks, events…" autocomplete="off" autofocus><div id="results"></div>`);
  results("");
}
function results(query) {
  const terms = query.toLowerCase().trim().split(/\s+/);
  // Prefer a title to an incidental mention (e.g. backlinks in a newer hub).
  const rank = ([title]) => {
    const name = title.toLowerCase();
    if (name.startsWith(terms.join(" "))) return 2;
    return terms.every(t => name.includes(t)) ? 1 : 0;
  };
  const items = [
    ...data.entries.map(e => [e.title,e.type,"entry",e.name,[e.cleaned,e.raw,...e.tags].join(" ")]),
    ...data.tasks.map((t,i) => [t.text,"task","edit",i,t.due || ""]),
    ...(agenda?.events || []).map((e,i) => [e.title,"event","event",i,e.date]),
    ...data.inbox.map((e,i) => [e.text,"inbox","openInbox",i,e.label]),
  ].filter(([title,type,,,extra]) => terms.every(t => (title+" "+type+" "+extra).toLowerCase().includes(t))).sort((a,b) => rank(b) - rank(a));
  $("#results").innerHTML = items.slice(0,50).map(([title,type,id,value]) =>
    `<button ${action(id,value)}><span class="clip">${esc(title)}</span><small>${type}</small></button>`).join("") ||
    '<p class="empty">No matches found.</p>';
}
async function write(routeName, payload, message) {
  if (busy || data?.processing || !data) return;
  busy = true;
  try {
    const result = await api(routeName, payload);
    if (!result.ok) throw new Error(result.reason || "Couldn’t apply this change.");
    dialog.close();
    feedback();
    await refresh();
    notify(message);
  } catch (error) {
    if (dialog.open) $("#form-error").textContent = error.message;
    else notify(error.message);
  } finally { busy = false; composer(); }
}
let focusOnNavigation = false;
function start(modeName = "Auto", text = "") {
  dialog.close();
  document.body.classList.remove("menu-open");
  $("#main").inert = false;
  if (pending || busy || data.processing) {
    location.hash = "today";
    return notify("Finish your current capture first.");
  }
  if (draft.value.trim() && (text || modeName !== mode)) {
    location.hash = "today";
    draft.focus();
    return notify("Finish your current draft before starting another.");
  }
  if (text) draft.value = text;
  mode = modeName;
  if (route() !== "today") {
    focusOnNavigation = true;
    location.hash = "today";
  } else {
    composer();
    draft.focus();
    draft.setSelectionRange(draft.value.length, draft.value.length);
  }
}
function toggleModes(show) {
  $("#modes").hidden = !show;
  $("#mode").setAttribute("aria-expanded", String(show));
}
function toggleSidebar() {
  if (matchMedia("(max-width: 760px)").matches) {
    const open = document.body.classList.toggle("menu-open");
    $("#main").inert = open;
    $(open ? ".brand .icon" : ".mobile-bar .icon")?.focus();
  } else save("collapsed",document.body.classList.toggle("collapsed"));
}
async function brief() {
  modal("Daily brief", '<div id="brief" class="body-text">Preparing your brief…</div>');
  const target = $("#brief");
  try {
    const { text } = await api("brief");
    target.innerHTML = text.split("\n\n").map(section => {
      const [heading, ...lines] = section.split("\n");
      return `<div><strong>${esc(heading)}</strong>${lines.map(line => `<p>${esc(line)}</p>`).join("")}</div>`;
    }).join("");
  }
  catch (error) { target.textContent = error.message; }
}
const actions = {
  sidebar: toggleSidebar, refresh, settings, brief, search, capture: () => capture(),
  yes: () => capture("yes"), no: () => capture("no"), park: () => capture(null),
  mode: () => toggleModes($("#modes").hidden),
  setMode: value => { mode = value; composer(); draft.focus(); },
  examples: () => modal("Try a capture", `<p>Select an example to put it in your draft. You can edit it before saving.</p>
    ${Object.entries(examples).map(([key,text]) =>
      `<button class="example" ${action("example",key)}>${icon(modes[key][0])}<span><b>${key}</b>${text}</span></button>`).join("")}`),
  example: key => start("Auto", key + ": " + examples[key]),
  start, schedule: () => start("Event", stamp(day(dayOffset)) + " "),
  addTask: () => taskDialog(), edit: index => taskDialog(data.tasks[index]),
  done: index => write("task/done", { text: data.tasks[index].text }, "Task completed"),
  restore: id => write("task/restore", { id }, "Task restored"),
  filter: value => { filter = value; render(); },
  tag: value => { tag = value; render(); },
  entry: entryDialog, event: i => eventDialog(agenda.events[i]),
  day: value => { dayOffset = Number(value); $("#agenda").innerHTML = agendaView(route() === "today"); },
  pin: id => {
    const ids = pins();
    save("pins", ids.includes(id) ? ids.filter(k => k !== id) : [id,...ids]);
    entryDialog(id);
    sidebar();
  },
  retry: i => { start("Auto", data.inbox[i].text); notify("After filing, mark the original resolved in Inbox."); },
  resolve: id => write("inbox/resolve", { id }, "Inbox item resolved"),
  openInbox: index => {
    dialog.close();
    const show = () => {
      const row = $("#inbox-" + index);
      row?.focus();
      row?.scrollIntoView({ block: "center" });
    };
    if (route() === "inbox") show();
    else {
      window.addEventListener("hashchange", show, { once:true });
      location.hash = "inbox";
    }
  },
  close: () => dialog.close(), dismiss: () => feedback(),
  undo: id => id && id !== data.undo.id ? notify("That action is no longer the latest change.") : modal("Undo last action?", `<p>Synapse will undo “${esc(data.undo.summary?.replace(/^synapse: /,""))}” in this vault. Google Calendar bookings are separate and will stay on your calendar.</p>
    <footer><button class="secondary" data-action="close">Cancel</button><button class="primary" ${action("confirmUndo", data.undo.id)}>Undo</button></footer>`),
  confirmUndo: id => write("undo", { id }, "Last action undone"),
};
document.addEventListener("click", event => {
  const button = event.target.closest("[data-action]");
  if (button?.dataset.action !== "mode") toggleModes(false);
  if (event.target.closest("#sidebar a, #sidebar button:not([data-action=sidebar])") && document.body.classList.contains("menu-open")) toggleSidebar();
  if (button && !button.disabled) actions[button.dataset.action]?.(button.dataset.value);
});
dialog.addEventListener("click", event => {
  const box = dialog.getBoundingClientRect();
  if (event.target === dialog && (event.clientX < box.left || event.clientX > box.right ||
    event.clientY < box.top || event.clientY > box.bottom)) dialog.close();
});
dialog.addEventListener("submit", event => {
  event.preventDefault();
  const form = event.target;
  const fields = Object.fromEntries(new FormData(form));
  if (form.id === "settings-form") {
    save("name", fields.name.trim());
    save("theme", fields.theme);
    dialog.close();
    setTheme();
    render();
  } else if (form.id === "task-form") {
    const original = form.dataset.original;
    const task = { text: fields.text, original, due: fields.due || null,
      priority: fields.priority, bucket: fields.waiting ? "waiting" : null };
    write(original ? "task/edit" : "task", task, original ? "Task updated" : "Task added");
  }
});
dialog.addEventListener("input", e => { if (e.target.id === "query") results(e.target.value); });
draft.addEventListener("input", fitDraft);
document.addEventListener("keydown", event => {
  if (event.isComposing || !data) return;
  if (event.key === "Escape") {
    toggleModes(false);
    if (!dialog.open && document.body.classList.contains("menu-open")) toggleSidebar();
    return;
  }
  if (event.key === "Enter" && event.target.id === "query") { event.preventDefault(); return $("#results button")?.click(); }
  if (dialog.open) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault(); search(); return;
  }
  if (event.target === draft && event.key === "Enter" && !event.shiftKey) {
    event.preventDefault(); capture(); return;
  }
  if (event.key === "n" && !event.metaKey && !event.altKey && !event.ctrlKey && event.target !== draft) {
    event.preventDefault(); start();
  }
});
window.addEventListener("hashchange", () => {
  filter = "Open"; tag = "";
  render();
  window.scrollTo(0,0);
  if (focusOnNavigation && route() === "today") {
    draft.focus();
    draft.setSelectionRange(draft.value.length, draft.value.length);
  }
  focusOnNavigation = false;
});
let resizeTimer;
new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(drawSky, 70);
}).observe($("#vista"));
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { setTheme(); render(); });
matchMedia("(max-width: 760px)").addEventListener("change", () => {
  document.body.classList.remove("menu-open");
  $("#main").inert = false;
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !busy && !dialog.open && !draft.value) refresh();
});
refresh();
