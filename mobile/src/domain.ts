// Device-local data and filing rules. The same drafts are reviewed for both
// modes. Neither parser writes to storage, contacts anyone or schedules anything.
export type Kind = 'thought' | 'note' | 'task' | 'event';
export type Mode = 'Auto' | 'Thought' | 'Note' | 'Task' | 'Event';
export type Priority = 'high' | 'normal' | 'low';

export type Draft = {
  kind: Kind;
  title: string;
  text: string;
  raw: string;
  tags: string[];
  links: string[];
  due: string | null;
  priority: Priority;
  waiting: boolean;
  date: string | null;
  time: string | null;
  durationMin: number;
  location: string;
  question: string | null;
};

export type Entry = Draft & {
  id: string;
  createdAt: string;
  done: boolean;
  pinned: boolean;
};

const two = (n: number) => String(n).padStart(2, '0');

export function dateKey(d = new Date()): string {
  return [String(d.getFullYear()).padStart(4, '0'), two(d.getMonth() + 1), two(d.getDate())].join('-');
}

function dayAtOffset(now: Date, offset: number) {
  return dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12));
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T12:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function validTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function validDuration(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 1440;
}

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const priority = (v: unknown): v is Priority => v === 'high' || v === 'normal' || v === 'low';
const kind = (v: unknown): v is Kind => v === 'task' || v === 'event' || v === 'note' || v === 'thought';

// Check structure on reload without applying capture-time rules. A trip to a
// different time zone must not make an otherwise valid past event disappear.
export function isEntry(v: unknown): v is Entry {
  return (
    record(v) &&
    kind(v.kind) &&
    typeof v.id === 'string' &&
    !!v.id.trim() &&
    typeof v.createdAt === 'string' &&
    Number.isFinite(Date.parse(v.createdAt)) &&
    typeof v.done === 'boolean' &&
    typeof v.pinned === 'boolean' &&
    typeof v.title === 'string' &&
    typeof v.text === 'string' &&
    typeof v.raw === 'string' &&
    strings(v.tags) &&
    strings(v.links) &&
    (v.question === null || typeof v.question === 'string') &&
    priority(v.priority) &&
    typeof v.waiting === 'boolean' &&
    (v.due === null || validDate(v.due)) &&
    (validDate(v.date) || (v.kind !== 'event' && v.date === null)) &&
    (validTime(v.time) || (v.kind !== 'event' && v.time === null)) &&
    validDuration(v.durationMin) &&
    typeof v.location === 'string'
  );
}

export function validateDraft(draft: Draft): string | null {
  if (!draft.title.trim()) return 'What should this be called?';
  if (draft.kind === 'task' && draft.due !== null && !validDate(draft.due)) return 'Choose a valid due date.';
  if (draft.kind !== 'event') return null;
  if (!validDate(draft.date)) return 'What day is the event?';
  if (!validTime(draft.time)) return 'What time does it start?';
  const start = new Date(draft.date + 'T' + draft.time + ':00');
  if (dateKey(start) !== draft.date || two(start.getHours()) + ':' + two(start.getMinutes()) !== draft.time) {
    return 'That time does not exist in this time zone. Choose another time.';
  }
  if (!validDuration(draft.durationMin)) return 'Choose a duration between 1 minute and 24 hours.';
  return null;
}

export function makeEntry(draft: Draft, id: string, now = new Date()): Entry {
  const issue = validateDraft(draft);
  if (issue) throw new Error(issue);
  const event = draft.kind === 'event',
    task = draft.kind === 'task';
  const entry: Entry = {
    ...draft,
    id,
    createdAt: now.toISOString(),
    title: draft.title.trim(),
    question: null,
    tags: [...draft.tags],
    links: [...draft.links],
    done: false,
    pinned: false,
    due: task ? draft.due : null,
    priority: task ? draft.priority : 'normal',
    waiting: task && draft.waiting,
    date: event ? draft.date : null,
    time: event ? draft.time : null,
    durationMin: event ? draft.durationMin : 60,
    location: event ? draft.location.trim() : '',
  };
  if (!isEntry(entry)) throw new Error('Review the details before saving.');
  return entry;
}

function draftFor(kind: Kind, raw: string, text: string): Draft {
  const tags = [...text.matchAll(/(?:^|\s)#([\p{L}\p{M}\p{N}_-]+)/gu)].map((m) => m[1].toLowerCase());
  const links = [...text.matchAll(/\[\[([^|#\]\n]+)(?:[|#][^\]\n]*)?\]\]/g)].map((m) => m[1].trim());
  return {
    kind,
    raw,
    text,
    title: text,
    tags: [...new Set(tags)],
    links: [...new Set(links.filter(Boolean))],
    due: null,
    priority: 'normal',
    waiting: false,
    date: null,
    time: null,
    durationMin: 60,
    location: '',
    question: null,
  };
}

const dayPattern = /\b(?:today|tomorrow|\d{4}-\d{2}-\d{2}|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;
const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function readDay(token: string | undefined, now: Date): string | null {
  if (!token) return null;
  if (/^\d/.test(token)) return validDate(token) ? token : null;
  const day = weekdays.indexOf(token.toLowerCase());
  const offset = day < 0 ? Number(/^tomorrow$/i.test(token)) : (day - now.getDay() + 7) % 7 || 7;
  return dayAtOffset(now, offset);
}

const clockPattern = /\b(?:noon|midnight|\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2})\b/gi;
const durationPattern =
  /\b(?:for\s+)?(\d+(?:\.\d+)?)\s*(h(?:ours?|rs?)?|m(?:ins?|inutes?)?)\b(?:\s+(\d+)\s*m(?:ins?|inutes?)?\b)?/i;

function clockMinutes(token: string): number | null {
  if (/^midnight$/i.test(token)) return 0;
  if (/^noon$/i.test(token)) return 720;
  const m = /^(\d+)(?::(\d+))?\s*(am|pm)?$/i.exec(token);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] || 0);
  if (minute > 59 || hour > 23) return null;
  if (m[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (/pm/i.test(m[3]) ? 12 : 0);
  }
  return hour * 60 + minute;
}

function readSchedule(draft: Draft, source: string, now: Date) {
  const days = [...source.matchAll(new RegExp(dayPattern, 'gi'))];
  const day = days[days.length - 1];
  const candidate = readDay(day?.[0], now);
  const date = days.every((m) => readDay(m[0], now) === candidate) ? candidate : null;
  const tokens: RegExpExecArray[] = day ? [day] : [];
  if (draft.kind === 'task') {
    draft.due = date;
    if (day && !date) draft.question = 'What is the correct due date?';
    if (/\b(?:urgent|asap|must|high priority)\b/i.test(source)) draft.priority = 'high';
    else if (/\b(?:low priority|someday)\b/i.test(source)) draft.priority = 'low';
    draft.waiting = /\b(?:waiting|blocked)\b/i.test(source);
  } else {
    draft.date = date;
    const clocks = [...source.matchAll(clockPattern)];
    const [start, end] = clocks;
    const length = durationPattern.exec(source);
    if (length) {
      draft.durationMin = Number(length[1]) * (/^h/i.test(length[2]) ? 60 : 1) + Number(length[3] || 0);
      tokens.push(length);
    }
    // In “2–3pm” only the end is an explicit clock. Ask before assuming AM
    // or PM for the other endpoint, especially for ranges spanning noon.
    const partialRange =
      start &&
      !end &&
      (/(?:^|\s)\d{1,2}\s*(?:to|until|[-–—])\s*$/i.test(source.slice(0, start.index)) ||
        /^\s*(?:to|until|[-–—])\s*\d{1,2}\b/i.test(source.slice(start.index + start[0].length)));
    if (start && !partialRange) {
      tokens.push(...clocks);
      const min = clockMinutes(start[0]);
      const until = end && clockMinutes(end[0]);
      const range =
        end && /^\s*(?:to|until|[-–—])\s*$/i.test(source.slice(start.index + start[0].length, end.index));
      if (min !== null && (!end || (range && until !== null && clocks.length === 2))) {
        draft.time = two(Math.floor(min / 60)) + ':' + two(min % 60);
        if (end && until !== null) {
          const minutes = until - min;
          draft.durationMin = length && draft.durationMin !== minutes ? 0 : minutes;
        }
      }
    }
  }

  // Remove only leading/trailing schedule details. Keep e.g. "Friday" in
  // "Choose a Friday playlist" and always preserve the original words.
  let title = draft.text;
  const ordered = tokens.sort((a, b) => b.index - a.index);
  for (const token of ordered) {
    if (!/^[\s.!?,]*$/.test(title.slice(token.index + token[0].length))) break;
    title = title
      .slice(0, token.index)
      .trimEnd()
      .replace(/(?:\b(?:by|on|at|due|due by|this|next|from|to|until)|[-–—])$/i, '')
      .trimEnd();
  }
  if (draft.kind === 'event') {
    let start = 0;
    for (const token of ordered.reverse()) {
      if (!/^[\s,]*(?:at|from|on|to|until|[-–—])?\s*$/i.test(title.slice(start, token.index))) break;
      start = token.index + token[0].length;
    }
    if (start) title = title.slice(start).replace(/^[,\s]+/, '');
  }
  draft.title = title;
  draft.text = title;
  draft.question ||= validateDraft(draft);
}

const prefix = /^(thought|note|task|todo|event|remember)\s*:\s*/i;
function requestedKind(mode: Mode, text: string): Kind | undefined {
  const name = mode === 'Auto' ? prefix.exec(text)?.[1].toLowerCase() : mode.toLowerCase();
  if (name === 'todo') return 'task';
  if (name === 'remember') return 'note';
  return kind(name) ? name : undefined;
}

export function parseCapture(message: string, mode: Mode = 'Auto', now = new Date()): Draft[] {
  return message
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((raw) => {
      const input = raw.trim();
      const text = input.replace(prefix, '');
      // Hide link and tag contents from the date parser, preserving string offsets.
      const source = text.replace(/\[\[[^\]\n]+\]\]|#\S+/g, (m) => ' '.repeat(m.length));
      const selected = requestedKind(mode, input);
      let type = selected;
      const unsure = /^(?:maybe i should|i should maybe|perhaps i should)\b/i.test(text);
      if (!type) {
        if (/^remember\b/i.test(text)) type = 'note';
        else if (unsure) type = 'thought';
        else if (
          /^(?:todo|(?:i )?(?:need to|have to|want to|must|gotta)|remind me to)\b/i.test(text) ||
          (dayPattern.test(source) && /\b(?:due|by)\s+/i.test(source))
        )
          type = 'task';
        else if (
          /^(?:meeting|appointment|dinner|lunch|breakfast|meet|call with|dentist|doctor)\b/i.test(text) ||
          (dayPattern.test(source) && source.match(clockPattern))
        )
          type = 'event';
        else if (/^(?:call|send|email|book|pick up|buy|finish|pay)\s+\S/i.test(text)) type = 'task';
        else type = 'thought';
      }
      const draft = draftFor(type, raw, text);
      if (type === 'task' || type === 'event') readSchedule(draft, source, now);
      else {
        draft.title = text.split(/\s+/).slice(0, 7).join(' ');
        if (unsure && !selected) draft.question = 'Is this a task or a thought?';
        draft.question ||= validateDraft(draft);
      }
      return draft;
    });
}

// Validate the gateway envelope again before constructing fresh, inert
// records. No IDs, permission state or calendar recipients come from GPT.
function requireValid(value: unknown): asserts value {
  if (!value)
    throw new Error('Could not verify the suggested filing. Review your capture or use local filing.');
}

const field = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && !/[\r\n\0]/.test(v);

// Model excerpts identify source text. The device supplies the actual original,
// including any prefixes, tags and links that were omitted from the excerpt.
function bindOriginals(items: unknown[], message: string) {
  const lines = message.split(/\r?\n/).filter((line) => line.trim());
  const excerpts = Array.from(items, (item) => {
    requireValid(record(item) && field(item.raw) && message.includes(item.raw));
    return { item, excerpt: item.raw.trim() };
  });
  if (lines.length > 1) {
    requireValid(lines.length === items.length);
    const assigned = new Map<string, Record<string, unknown>>();
    for (const { item, excerpt } of excerpts) {
      const matches = lines.filter((line) => line.includes(excerpt));
      requireValid(matches.length === 1 && !assigned.has(matches[0]));
      assigned.set(matches[0], item);
    }
    return lines.map((original) => ({ original, item: assigned.get(original)! }));
  }
  if (items.length === 1) return [{ original: message, item: excerpts[0].item }];

  // Split a single line only if the excerpts uniquely cover it in order.
  // Keep the separators so the originals can reconstruct the exact input.
  const separators = /^[\s,;.!?&+–—-]*$/;
  const starts = excerpts.map(({ excerpt }) => message.indexOf(excerpt));
  let end = 0;
  const parts = excerpts.map(({ item, excerpt }, i) => {
    const start = starts[i];
    requireValid(
      start >= end && start === message.lastIndexOf(excerpt) && separators.test(message.slice(end, start)),
    );
    // A boundary inside a word, #tag or [[linked title]] changes its meaning.
    if (i > 0)
      requireValid(
        /[\s,;.!?&+–—]/.test(message[start - 1]) &&
          message.lastIndexOf('[[', start - 1) <= message.lastIndexOf(']]', start - 1),
      );
    end = start + excerpt.length;
    return { item, original: message.slice(i === 0 ? 0 : start, starts[i + 1]) };
  });
  requireValid(separators.test(message.slice(end)));
  return parts;
}

export function decodeGPT(payload: unknown, message: string, mode: Mode = 'Auto'): Draft[] {
  requireValid(
    record(payload) && Array.isArray(payload.items) && payload.items.length > 0 && payload.items.length <= 64,
  );
  const items: unknown[] = payload.items;
  const addresses = new Set(message.match(/[\w.%+'-]+@(?:[\w-]+\.)+[a-z]{2,}/gi));
  return bindOriginals(items, message).map(({ item, original }) => {
    const { type, title, cleaned, question, confidence, tags, links, topic, event, task } = item;
    requireValid(kind(type) || type === 'unclear' || type === 'correction');
    requireValid(field(title) && typeof cleaned === 'string' && cleaned.trim() && !cleaned.includes('\0'));
    requireValid(
      typeof confidence === 'number' &&
        confidence >= 0 &&
        confidence <= 1 &&
        (question === null || field(question)) &&
        (topic === null || field(topic)),
    );
    requireValid(strings(tags) && tags.every(field) && Array.isArray(links));
    const selected = requestedKind(mode, original.trim());
    requireValid(!selected || type === selected || type === 'unclear');
    const result = draftFor(kind(type) ? type : selected || 'thought', original, original);
    result.text = cleaned;
    result.title = title.trim();
    const targets = links.map((link: unknown) => {
      requireValid(
        record(link) &&
          field(link.target) &&
          !/[\[\]]/.test(link.target) &&
          field(link.reason) &&
          typeof link.isNewHub === 'boolean',
      );
      return link.target.trim();
    });
    result.tags = [...new Set([...tags.map((t) => t.trim().toLowerCase()), ...result.tags])];
    result.links = [...new Set([...result.links, ...targets])];
    if (type === 'task') {
      requireValid(
        record(task) &&
          priority(task.priority) &&
          (task.bucket === null || task.bucket === 'waiting') &&
          (task.due === null || validDate(task.due)),
      );
      result.due = task.due;
      result.priority = task.priority;
      result.waiting = task.bucket === 'waiting';
    } else requireValid(task === null);
    if (type === 'event') {
      requireValid(
        record(event) &&
          (event.date === null || validDate(event.date)) &&
          (event.time === null || validTime(event.time)) &&
          (event.durationMin === null || validDuration(event.durationMin)) &&
          (event.location === null || field(event.location)) &&
          strings(event.attendees) &&
          event.attendees.every((email) => addresses.has(email)),
      );
      result.date = event.date;
      result.time = event.time;
      result.location = event.location || '';
      result.durationMin = event.durationMin ?? 60;
    } else requireValid(event === null);
    result.question = question || validateDraft(result);
    if (!kind(type) || confidence < 0.8) result.question ||= 'How should this be filed?';
    return result;
  });
}

function taskScore(task: Entry, today: string): number {
  const importance = task.priority === 'high' ? 40 : task.priority === 'low' ? -20 : 0;
  // Comparing date-only keys as UTC avoids the hour added or lost at DST.
  const day = Date.parse(today);
  if (!task.due) {
    const age = (day - Date.parse(dateKey(new Date(task.createdAt)))) / 86400000;
    return importance - (age > 30 ? 10 : 0);
  }
  const days = (Date.parse(task.due) - day) / 86400000;
  return importance + (days < 0 ? 100 : days === 0 ? 50 : days <= 2 ? 30 : days <= 7 ? 15 : 0);
}

export function rankedTasks(entries: readonly Entry[], now = new Date()): Entry[] {
  const today = dateKey(now);
  return entries
    .filter((item) => item.kind === 'task' && !item.done)
    .sort((a, b) => Number(a.waiting) - Number(b.waiting) || taskScore(b, today) - taskScore(a, today));
}

export function agendaForDay(entries: readonly Entry[], date: string): Entry[] {
  if (!validDate(date)) return [];
  const start = new Date(date + 'T00:00:00');
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return entries
    .filter((item) => {
      if (item.kind === 'task') return !item.done && item.due === date;
      if (item.kind !== 'event' || !item.date || !item.time) return false;
      const when = new Date(item.date + 'T' + item.time + ':00').getTime();
      return when < end.getTime() && when + item.durationMin * 60000 > start.getTime();
    })
    .sort(
      (a, b) =>
        Number(a.kind === 'event') - Number(b.kind === 'event') ||
        (a.date || '').localeCompare(b.date || '') ||
        (a.time || '').localeCompare(b.time || ''),
    );
}

export function examples(now = new Date()): Entry[] {
  const seeds: [string, string?][] = [
    [
      'Thought: Leave a few quiet minutes between meetings to collect the ideas worth keeping. #focus [[Studio journal]]',
      'Space between meetings',
    ],
    [
      'Thought: A pocket sketchbook could be the travel diary. One page for every train ride. #travel [[Kyoto itinerary]]',
      'A sketchbook for the road',
    ],
    [
      'Thought: Try opening the studio with a ten-minute walk before looking at messages. #focus [[Studio journal]]',
      'The first ten minutes',
    ],
    ['Note: Collect the sketches, drafts and questions from this week. #studio', 'Studio journal'],
    ['Note: Start in the gardens, then walk to the independent bookshops. #travel', 'Kyoto itinerary'],
    ['Task: Send the launch brief to Maya by today'],
    ['Task: Review onboarding wireframes today'],
    ['Task: Book train tickets to Kyoto tomorrow'],
    ['Event: Product sync today at 9:30am for 30 minutes'],
    ['Event: Lunch with Maya today at 12:30pm'],
    ['Event: Studio time today from 3pm to 4:30pm'],
    ['Event: Gallery visit tomorrow at noon'],
  ];
  return seeds.map(([line, title], i) => {
    const [draft] = parseCapture(line, 'Auto', now);
    if (title) draft.title = title;
    if (i === 5) draft.priority = 'high';
    const entry = makeEntry(draft, 'demo-' + i, new Date(now.getTime() - (12 + i * 95) * 60000));
    entry.pinned = title === 'Studio journal';
    return entry;
  });
}

type TimeSlot = { date: string | null; time: string | null; durationMin: number; title: string };
// Compare actual instants so the end of one meeting can be the start of the next.
export function overlaps(slot: TimeSlot, others: TimeSlot[]) {
  if (!slot.date || !slot.time) return [];
  const start = Date.parse(slot.date + 'T' + slot.time + ':00');
  const end = start + slot.durationMin * 60000;
  return others.filter((other) => {
    if (!other.date || !other.time) return false;
    const at = Date.parse(other.date + 'T' + other.time + ':00');
    return start < at + other.durationMin * 60000 && at < end;
  });
}
