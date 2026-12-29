/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  agendaForDay,
  dateKey,
  decodeGPT,
  examples,
  isEntry,
  makeEntry,
  parseCapture,
  rankedTasks,
  validateDraft,
} from '../src/domain.ts';
import type { Draft, Entry, Mode } from '../src/domain.ts';

const now = new Date(2028, 1, 28, 23, 45); // Monday, before leap day in local time
const parse = (message: string, mode: Mode = 'Auto') => parseCapture(message, mode, now);
const entry = (message: string, changes: Partial<Entry> = {}) => ({
  ...makeEntry(parse(message)[0], message, now),
  ...changes,
});

test('mixed local capture preserves each original, including whitespace, and unique tags and wikilinks', () => {
  const lines = [
    '  More walks before work. #Café #café #散歩 [[Morning|walk]] [[Morning#Hours]]  ',
    'Task: Send the launch brief by tomorrow',
    'Event: Dinner with Jules Friday at 7pm',
    'Remember: West entrance on Sundays',
  ];
  const entries = parse(lines.join('\r\n\r\n'));
  assert.deepEqual(
    entries.map((e) => e.raw),
    lines,
  );
  assert.deepEqual(
    entries.map((e) => e.kind),
    ['thought', 'task', 'event', 'note'],
  );
  assert.deepEqual(entries[0].tags, ['café', '散歩']);
  assert.deepEqual(entries[0].links, ['Morning']);
  assert.equal(entries[1].due, '2028-02-29');
  assert.equal(entries[1].title, 'Send the launch brief');
  assert.equal(entries[2].date, '2028-03-03');
  assert.equal(entries[2].time, '19:00');
  assert.equal(entries[3].text, 'West entrance on Sundays');
  assert.deepEqual(parse(' \n   '), []);
});

test('manual modes and explicit prefixes override guesses', () => {
  const text = 'Dinner today at 9pm';
  for (const mode of ['Thought', 'Note', 'Task', 'Event'] as const) {
    const [draft] = parse(text, mode);
    assert.equal(draft.kind, mode.toLowerCase());
    assert.equal(draft.raw, text);
  }
  assert.equal(parse('Thought: Dinner today at 8pm')[0].kind, 'thought');
  assert.equal(parse('Task: Dinner today at 8pm', 'Note')[0].kind, 'note');
  assert.equal(parse('[[Friday]] and #12am')[0].kind, 'thought');
  assert.equal(parse('Task: Pick a [[Friday]] playlist')[0].due, null);
  assert.equal(parse('Call Lou tomorrow')[0].kind, 'task');
  assert.equal(parse('Buy groceries')[0].kind, 'task');
  assert.equal(parse('Dentist tomorrow')[0].kind, 'event');
  assert.ok(parse('Maybe I should order paint')[0].question?.includes('task'));
});

test('weekday recurrence, midnight, noon, 24-hour times, ISO prefixes, ranges and durations', () => {
  const drafts = parse(
    [
      'Breakfast Monday at 12am',
      'Lunch tomorrow at noon',
      'Visit today 13:15 for 1h 30m',
      'Tour today from 2pm to 3:15pm',
      '2028-03-01 11:00 Gallery opening',
      '2028-03-02 Workshop 08:00 for 1.5 hours',
      'Concert tomorrow 9pm–11pm',
    ].join('\n'),
    'Event',
  );
  assert.deepEqual(
    drafts.map((d) => [d.title, d.date, d.time, d.durationMin]),
    [
      ['Breakfast', '2028-03-06', '00:00', 60],
      ['Lunch', '2028-02-29', '12:00', 60],
      ['Visit', '2028-02-28', '13:15', 90],
      ['Tour', '2028-02-28', '14:00', 75],
      ['Gallery opening', '2028-03-01', '11:00', 60],
      ['Workshop', '2028-03-02', '08:00', 90],
      ['Concert', '2028-02-29', '21:00', 120],
    ],
  );
  assert.equal(dateKey(now), '2028-02-28');
});

test('ambiguous and impossible event details are editable before filing', () => {
  for (const message of [
    'Tea tomorrow',
    'Dinner at 7pm',
    'Tomorrow 5pm',
    'Lunch 2027-02-29 at noon',
    'Meeting today 24:80',
    'Dinner Tuesday 13:15pm',
    'Event today or tomorrow 3pm',
    'Lunch today 12pm to 11am',
    'Concert today from 1pm to 3pm for 30 minutes',
    'Dinner tomorrow 2–3pm',
    'Visit tomorrow 2pm to 4',
  ]) {
    const [draft] = parse(message, 'Event');
    assert.ok(draft.question, message);
    assert.ok(validateDraft(draft), message);
    assert.throws(() => makeEntry(draft, 'invalid', now));
  }
  const [draft] = parse('Dinner today');
  assert.equal(draft.time, null);
  const event = makeEntry({ ...draft, time: '18:30' }, 'dinner', now);
  assert.equal(event.question, null);
  assert.equal(event.raw, 'Dinner today');
  assert.ok(isEntry(event));
  assert.ok(validateDraft({ ...draft, kind: 'task', due: '2028-02-30' }));
});

test('date validation checks skipped local hours, while reload is timezone-independent', () => {
  const prior = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    const [draft] = parse('Morning run 2028-03-12 at 02:30', 'Event');
    assert.match(validateDraft(draft) || '', /time zone/i);
    assert.ok(isEntry({ ...draft, id: 'foreign', createdAt: now.toISOString(), done: false, pinned: false }));
    assert.equal(dateKey(new Date('2028-02-29T01:00:00Z')), '2028-02-28');
  } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
});

test('ranking distinguishes urgent, stale, overdue, waiting, and completed tasks', () => {
  const list = [
    entry('Task: Waiting for art by 2028-02-26'),
    entry('Task: Normal'),
    entry('Task: Old', { createdAt: '2027-12-01T00:00:00Z' }),
    entry('Task: Low priority'),
    entry('Task: Tomorrow by tomorrow'),
    entry('Task: Done by today', { done: true }),
    entry('Must send today'),
    entry('Task: Overdue by 2028-02-25'),
    entry('Thought: Nothing'),
  ];
  assert.deepEqual(
    rankedTasks(list, now).map((t) => t.id),
    [list[7].id, list[6].id, list[4].id, list[1].id, list[2].id, list[3].id, list[0].id],
  );
  assert.equal(list[0].waiting, true);
  assert.equal(list[6].priority, 'high');
});

test('agenda includes open deadlines, overnight overlaps, and no midnight spillover', () => {
  const entries = [
    entry('Dinner today 7pm'),
    entry('Task: Print today'),
    entry('Meeting today 10am'),
    entry('Event: Train 2028-02-27 23:30 for 90 min'),
    entry('Event: Taxi 2028-02-27 23:30 for 30 min'),
    entry('Task: Done today', { done: true }),
    entry('Lunch tomorrow noon'),
  ];
  assert.deepEqual(
    agendaForDay(entries, dateKey(now)).map((e) => e.title),
    ['Print', 'Train', 'Meeting', 'Dinner'],
  );
  assert.deepEqual(
    agendaForDay(entries, '2028-02-29').map((e) => e.title),
    ['Lunch'],
  );
  assert.deepEqual(agendaForDay(entries, '2028-02-30'), []);
});

const input = 'Dinner at seven with Jay tomorrow';
const event = {
  type: 'event',
  raw: input,
  title: 'Dinner',
  cleaned: 'Dinner with Jay',
  question: null,
  tags: ['food'],
  links: [{ target: 'Food', reason: 'Dinner ideas', isNewHub: false }],
  topic: null,
  confidence: 0.99,
  task: null,
  event: { date: '2028-02-29', time: '19:00', durationMin: 45, location: 'The park', attendees: [] },
};

test('GPT suggestions become inert editable drafts and always preserve the original', () => {
  const [suggestion] = decodeGPT({ items: [{ ...event, id: 'untrusted', pinned: true }] }, input);
  assert.equal(suggestion.date, '2028-02-29');
  assert.equal(suggestion.durationMin, 45);
  assert.equal(suggestion.raw, input);
  assert.equal(suggestion.location, 'The park');
  assert.deepEqual(suggestion.links, ['Food']);
  const original = '  Event: ' + input + ' [[Garden]] #family  ';
  const [quoted] = decodeGPT({ items: [event] }, original);
  assert.equal(quoted.raw, original);
  assert.deepEqual(quoted.links, ['Garden', 'Food']);
  assert.deepEqual(quoted.tags, ['food', 'family']);
  assert.throws(() => decodeGPT({ items: [event] }, 'Task: ' + input));
  for (const key of ['id', 'pinned', 'attendees', 'event']) assert.equal(key in suggestion, false);
  const task = {
    ...event,
    type: 'task',
    event: null,
    task: { due: '2028-03-01', priority: 'high', bucket: 'waiting' },
  };
  const [draft] = decodeGPT({ items: [task] }, input, 'Task');
  assert.equal(draft.waiting, true);
  assert.equal(draft.due, '2028-03-01');
  assert.equal(draft.priority, 'high');
  const [missing] = decodeGPT({ items: [{ ...event, event: { ...event.event, time: null } }] }, input);
  assert.ok(missing.question);
  const [unclear] = decodeGPT({ items: [{ ...event, type: 'unclear', event: null }] }, input, 'Event');
  assert.equal(unclear.kind, 'event');
  assert.ok(unclear.question);
  assert.ok(decodeGPT({ items: [{ ...event, confidence: 0.4 }] }, input)[0].question);
});

const taskExcerpt = (raw: string) => ({
  ...event,
  raw,
  title: raw,
  cleaned: raw,
  type: 'task',
  event: null,
  tags: [],
  links: [],
  task: { due: null, priority: 'normal', bucket: null },
});

test('GPT excerpts identify separate complete lines, keeping the original order, tags, links and prefixes', () => {
  const lines = [
    '  Task: Buy coffee tomorrow #market [[Coffee list]] ',
    'Task: Order milk Friday #market [[Groceries|list]]',
  ];
  const message = lines.join('\r\n\r\n');
  const items = ['Order milk', 'Buy coffee'].map(taskExcerpt);
  const drafts = decodeGPT({ items }, message);
  assert.deepEqual(
    drafts.map((d) => d.raw),
    lines,
  );
  assert.deepEqual(
    drafts.map((d) => d.title),
    ['Buy coffee', 'Order milk'],
  );
  assert.deepEqual(
    drafts.map((d) => d.tags),
    [['market'], ['market']],
  );
  assert.deepEqual(
    drafts.map((d) => d.links),
    [['Coffee list'], ['Groceries']],
  );
  assert.throws(() => decodeGPT({ items }, message.replace('Task:', 'Note:')), /verify/);
  for (const raw of [
    ['Task:', 'Task:'],
    ['Buy coffee', 'Buy coffee'],
    ['Buy coffee', 'tomorrow'],
    ['#market', 'Order milk'],
    ['Buy coffee'],
    [message],
    ['Buy', 'coffee', 'Order milk'],
  ])
    assert.throws(() => decodeGPT({ items: raw.map(taskExcerpt) }, message), /verify/);
});

test('GPT splitting one line preserves every character or declines the whole suggestion', () => {
  const message = '  Buy beans #market;   Order milk [[Groceries]]!  ';
  const split = (source: string, ...quotes: string[]) =>
    decodeGPT({ items: quotes.map(taskExcerpt) }, source);
  const drafts = split(message, 'Buy beans #market', 'Order milk [[Groceries]]');
  assert.equal(drafts.map((d) => d.raw).join(''), message);
  assert.deepEqual(drafts[0].tags, ['market']);
  assert.deepEqual(drafts[1].links, ['Groceries']);
  assert.throws(() => split(message, 'Buy beans', 'Order milk'), /verify/);
  assert.throws(() => split(message, 'Order milk [[Groceries]]', 'Buy beans #market'), /verify/);
  assert.throws(() => split('Buy milk; Buy milk', 'Buy milk', 'Buy milk'), /verify/);
  assert.throws(() => split('Buy new shoes', 'Buy new', 'new shoes'), /verify/);
  assert.throws(() => split('Buy milk; Order tea tomorrow', 'Buy milk', 'Order tea'), /verify/);
  assert.throws(() => split('Buy beans #market; Order milk', 'Buy beans #mar', 'ket; Order milk'), /verify/);
  assert.throws(
    () => split('Buy [[Market list]]; Order milk', 'Buy [[Market', 'list]]; Order milk'),
    /verify/,
  );
});

test('GPT rejects incomplete captures, fabricated details, invalid dates and nested shape errors', () => {
  for (const value of [
    null,
    {},
    { items: [] },
    { items: [event, false] },
    { items: Array(65).fill(event) },
    ...[
      { type: 'unknown' },
      { confidence: 1.7 },
      { raw: 'not supplied' },
      { title: 'Not\na title' },
      { tags: ['ok', null] },
      { links: [{ target: 'test' }] },
      { event: null },
      { event: { ...event.event, time: '25:01' } },
      { event: { ...event.event, date: '2028-02-31' } },
      { event: { ...event.event, durationMin: -1 } },
      { event: { ...event.event, attendees: ['other@example.test'] } },
      { task: { priority: 'high', due: null, bucket: null } },
    ].map((fields) => ({ items: [{ ...event, ...fields }] })),
  ])
    assert.throws(() => decodeGPT(value, input), /verify/);
  assert.throws(() => decodeGPT({ items: [event] }, input, 'Note'));
  assert.throws(() => decodeGPT({ items: [event] }, input + '\nTask: Send the draft'));
});

test('reloading validates the stored shape and keeps edits to historical items', () => {
  const item = entry('Task: Schedule a visit by 2011-02-03');
  const edited = { ...item, title: 'New title', done: true, pinned: true, tags: ['東京'], text: '' };
  assert.ok(isEntry(edited));
  for (const invalid of [
    null,
    {},
    { ...item, done: 1 },
    { ...item, due: 'today' },
    { ...item, tags: [0] },
    { ...item, kind: 'unknown' },
    { ...item, createdAt: '' },
  ]) {
    assert.equal(isEntry(invalid), false);
  }
  const changed: Draft = { ...item, kind: 'note' };
  const note = makeEntry(changed, 'different-id', now);
  assert.equal(note.due, null);
  assert.equal(note.raw, item.raw);
});

test('example data is freshly generated, removable, linked, and anchored to the current day', () => {
  const data = examples(now);
  assert.ok(data.every((e) => isEntry(e) && e.id.startsWith('demo-')));
  assert.equal(new Set(data.map((e) => e.id)).size, data.length);
  assert.equal(data.filter((e) => e.kind === 'thought').length, 3);
  assert.ok(data.every((e) => e.links.every((link) => data.some((t) => t.title === link))));
  assert.ok(agendaForDay(data, '2028-02-28').length);
  assert.ok(agendaForDay(data, '2028-02-29').length);
  data[0].tags.push('test');
  assert.equal(examples(now)[0].tags.includes('test'), false);
});

test('conflicts include overnight events and exclude adjacent appointments', async () => {
  const { overlaps } = await import('../src/domain.ts');
  const meeting = { title: 'Review', date: '2026-03-04', time: '00:05', durationMin: 15 };
  const late = { title: 'Late flight', date: '2026-03-03', time: '23:55', durationMin: 30 };
  assert.deepEqual(
    overlaps(meeting, [
      late,
      { ...meeting, time: '00:20' },
      { ...meeting, time: '23:20' },
      { ...meeting, time: null },
    ]),
    [late],
  );
});
