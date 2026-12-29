// A throwaway workspace for testing and screenshots. No .env or personal files.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "./config.js";
import { dateStamp, Vault, timeStamp } from "./vault.js";
import { addTask } from "./tasks.js";
import { getCalendar } from "./gcal.js";
import { listen } from "./server.js";

process.env.SYNAPSE_MOCK = "1";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-demo-"));
const cfg = { ...loadConfig(root), demo: true, displayName: "Alex", repoRoot: process.cwd(), vaultPath: root };
for (const dir of ["notes", "thoughts", "archive", "memory"]) fs.mkdirSync(path.join(root, dir));
fs.copyFileSync("vault-template/memory/agent-rules.md", path.join(root, "memory/agent-rules.md"));
const vault = new Vault(root);
const day = offset => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return dateStamp(d);
};
const calendar = getCalendar(cfg, vault);
for (const [title, offset, time, durationMin, location] of [
  ["Product sync", 0, "09:30", 30, "Studio"],
  ["Lunch with Maya", 0, "12:30", 60, "Café Flora"],
  ["Deep work", 0, "15:00", 90, null],
  ["Design critique", 1, "10:00", 45, "Studio"],
  ["Dinner with Sam", 2, "19:00", 90, null],
  ["Photo walk", 4, "08:00", 60, "Botanical garden"],
]) await calendar.create({ title, date: day(offset), time, durationMin, location });

for (const [cleaned, offset, priority = "normal", bucket] of [
  ["Send the launch brief to Maya", 0, "high"],
  ["Review onboarding wireframes", 0],
  ["Book train tickets to Kyoto", 1],
  ["Outline the next newsletter", 3],
  ["Update portfolio case studies", 5],
  ["Pick up film from the lab", null],
  ["Get feedback on the field guide", null, "normal", "waiting"],
]) addTask(vault, { cleaned, due: offset == null ? null : day(offset), priority, bucket });

vault.appendTopicNote({ topic: "Reading list", cleaned: "The Creative Act, A Pattern Language, The Art of Noticing." });
const ideas = [
  ["Designing for quiet moments", "A calmer home screen could make space for reflection before the next task.", "design", "Studio journal", 12],
  ["The value of walking meetings", "Try taking one conversation outside each week. Movement changes the pace of an idea.", "habits", "Daily rituals", 105],
  ["A field guide to Kyoto", "Collect independent print shops, tiny gardens and listening bars on a shared map.", "travel", "Kyoto itinerary", 1440],
  ["A better first five minutes", "Show one useful example in the first session and let people explore at their own pace.", "design", "Studio journal", 2880],
  ["Daylight as a cue", "Move the long writing block to the window seat while the light is still soft.", "writing", "Daily rituals", 4320],
  ["Listening rooms", "Record short soundscapes along the river for the travel diary.", "travel", "Kyoto itinerary", 5760],
  ["Tools for focus", "Bring the quiet of a reading room into the studio. Start with a phone-free table.", "design", "Studio journal", 7200],
  ["Recipes from the road", "Ask friends for the one dish that reminds them of home.", "travel", "Kyoto itinerary", 8640],
  ["Book margins", "Collect the observations that readers scribble in the margins of their books.", "writing", "Reading list", 10080],
  ["The library as a studio", "Bring a notebook to the reading room for a session of quiet sketching.", "design", "Studio journal", 11520, "Reading list"],
  ["A pocket notebook", "One notebook for morning pages and ideas from the train.", "writing", "Daily rituals", 12960, "Kyoto itinerary"],
  ["Leaving the desk", "Save afternoons for research outside the studio.", "habits", "Daily rituals", 14400, "Studio journal"],
  ["Finding local type", "Photograph painted shop signs for the studio archive.", "lettering", "Kyoto itinerary", 15840, "Studio journal"],
  ["A short essay a week", "Read an essay over coffee and write a one-line response.", "writing", "Daily rituals", 17280, "Reading list"],
];
for (const [title, cleaned, tag, target, minutes, second] of ideas) {
  const name = vault.writeThought({
    title, raw: cleaned.toLowerCase(), cleaned, tags: [tag],
    links: [target,second].filter(Boolean).map(target => ({ target, reason: "Part of " + target, isNewHub: true })),
  });
  const file = vault.p("thoughts", name + ".md");
  const stamp = timeStamp(new Date(Date.now() - minutes * 60_000));
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^date: .*$/m, "date: " + stamp));
}
vault.appendInbox("Needs clarification", "Maybe turn the travel sketches into postcards?");
vault.appendInbox("Incomplete event", "Catch up with Nina next week");
vault.ensureRepo();
const server = listen(cfg);
function stop() {
  server.close(() => fs.rmSync(root, { force: true, recursive: true }));
  server.closeAllConnections();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
