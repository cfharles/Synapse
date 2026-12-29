/// <reference types="node" />
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { dateKey } from '../src/domain.ts';

// Load only the adapter being tested. Native imports must be explicitly faked.
function adapter(name: 'device' | 'device.web', modules: Record<string, unknown>, globals = {}) {
  const file = new URL('../src/' + name + '.ts', import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(
    outputText,
    {
      Date,
      Blob,
      exports,
      ...globals,
      require(id: string) {
        assert.ok(Object.hasOwn(modules, id), 'Unexpected import ' + id);
        return modules[id];
      },
    },
    { filename: file.pathname },
  );
  return exports as typeof import('../src/device.ts');
}

function phone(fakes: Record<string, unknown>, OS = 'ios') {
  return adapter('device', {
    'react-native': { Platform: { OS } },
    './domain': { dateKey },
    'expo-calendar': {},
    'expo-calendar/legacy': {},
    'expo-notifications': {},
    'expo-file-system': {},
    'expo-sharing': {},
    ...fakes,
  });
}

process.env.TZ = 'America/New_York';
const start = new Date('2026-03-08T00:00:00'),
  end = new Date('2026-03-10T00:00:00');
const reader = {
  EntityTypes: { EVENT: 'event' },
  EventStatus: { CANCELED: 'canceled' },
  getCalendarPermissions: async () => ({ granted: true }),
  getCalendars: async () => [{ id: 'test' }],
};

test('calendar reads never prompt and cannot read after revocation', async () => {
  let granted = false,
    prompts = 0,
    reads = 0;
  const api = phone({
    'expo-calendar': {
      ...reader,
      getCalendarPermissions: async () => ({ granted, canAskAgain: prompts === 0 }),
      requestCalendarPermissions: async () => {
        prompts++;
        granted = true;
        return { granted };
      },
      listEvents: async () => {
        reads++;
        return [];
      },
    },
  });
  await assert.rejects(api.readCalendar(start, end), /Allow calendar/);
  assert.equal(prompts, 0);
  assert.equal(await api.requestCalendar(), true);
  await api.readCalendar(start, end);
  granted = false;
  assert.equal(await api.requestCalendar(), false);
  await assert.rejects(api.readCalendar(start, end), /Allow calendar/);
  assert.equal(prompts, 1);
  assert.equal(reads, 1);
});

test('overnight and recurring events preserve their original starts and exclude canceled rows', async () => {
  const event = (id: string, startDate: string | Date, endDate: string | Date, extra = {}) => ({
    id,
    title: id,
    startDate,
    endDate,
    ...extra,
  });
  const events = [
    event('past', '2026-03-07T21:00:00', start),
    event('next', end, '2026-03-10T23:00:00'),
    event('early', '2026-03-07T21:15:00', '2026-03-08T00:30:00'),
    event('repeat', '2026-03-08T01:30:00', '2026-03-08T03:30:00'),
    event('repeat', '2026-03-09T01:30:00', '2026-03-09T03:30:00'),
    event('trip', '2026-03-08T23:45:00', '2026-03-10T00:30:00'),
    event('bad', 'unknown', end),
    event('a', start, end, { status: 'canceled' }),
    event('b', start, end, { status: 'cancelled' }),
    event('break', '2026-03-08', '2026-03-09', { allDay: true }),
  ];
  const api = phone({ 'expo-calendar': { ...reader, listEvents: async () => [...events, events[4]] } });
  const rows = await api.readCalendar(start, end);
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  assert.deepEqual(
    Array.from(rows, (r) => [r.title, r.date.slice(8), r.time, r.durationMin]),
    [
      ['early', '07', '21:15', 195],
      ['break', '08', null, 1380],
      ['repeat', '08', '01:30', 60],
      ['trip', '08', '23:45', 1485],
      ['repeat', '09', '01:30', 120],
    ],
  );
  const secondDay = await api.readCalendar(new Date('2026-03-09T00:00:00'), end);
  assert.deepEqual(
    Array.from(secondDay, (r) => r.id),
    [rows[3].id, rows[4].id],
  );
});

test('Android UTC all-day events keep their local date across the fall clock change', async () => {
  const api = phone(
    {
      'expo-calendar': {
        ...reader,
        listEvents: async () => [
          {
            allDay: true,
            startDate: '2026-11-01T00:00:00Z',
            endDate: '2026-11-02T00:00:00Z',
          },
        ],
      },
    },
    'android',
  );
  const rows = await api.readCalendar(new Date(2026, 10, 1), new Date(2026, 10, 3));
  assert.deepEqual(
    Array.from(rows, (r) => [r.date, r.time, r.durationMin]),
    [['2026-11-01', null, 1500]],
  );
});

test('only an explicit save in the system editor confirms an event and double taps open one sheet', async () => {
  let action = 'saved',
    opens = 0;
  const api = phone({
    'expo-calendar': { CalendarDialogResultActions: { saved: 'saved' } },
    'expo-calendar/legacy': {
      createEventInCalendarAsync: async (event: { startDate: Date; endDate: Date }) => {
        opens++;
        assert.equal(event.startDate.getHours(), 9);
        assert.equal(+event.endDate - +event.startDate, 1800000);
        return { action };
      },
    },
  });
  const input = { title: 'Review', date: '2026-03-08', time: '09:15', durationMin: 30, location: '' };
  for (const change of [{ title: ' ' }, { date: '2026-02-31' }, { time: '02:25' }, { durationMin: 0 }]) {
    await assert.rejects(api.addToCalendar({ ...input, ...change }), /Check/);
  }
  const first = api.addToCalendar(input);
  await assert.rejects(api.addToCalendar(input), /open calendar/);
  assert.ok(await first);
  assert.equal(opens, 1);
  for (action of ['canceled', 'deleted', 'done']) assert.equal(await api.addToCalendar(input), false);
});

test('one quiet 9am reminder, denial, revocation and disabling during enable', async () => {
  let prompts = 0,
    granted = false,
    canAskAgain = false;
  const scheduled = new Set(['unrelated']);
  const api = phone({
    'expo-notifications': {
      SchedulableTriggerInputTypes: { DAILY: 'daily' },
      IosAuthorizationStatus: { PROVISIONAL: 3 },
      getPermissionsAsync: async () => ({ granted, canAskAgain }),
      requestPermissionsAsync: async () => {
        prompts++;
        granted = true;
        return { granted };
      },
      scheduleNotificationAsync: async (request: {
        identifier: string;
        content: { sound: boolean };
        trigger: { type: string; hour: number; minute: number };
      }) => {
        assert.equal(request.content.sound, false);
        const { type, hour, minute } = request.trigger;
        assert.deepEqual([type, hour, minute], ['daily', 9, 0]);
        scheduled.add(request.identifier);
      },
      getAllScheduledNotificationsAsync: async () => [...scheduled].map((identifier) => ({ identifier })),
      cancelScheduledNotificationAsync: async (id: string) => scheduled.delete(id),
    },
  });
  assert.equal(await api.reminderActive(), false);
  assert.equal(await api.enableReminder(), false);
  assert.equal(prompts, 0);
  canAskAgain = true;
  await Promise.all([api.enableReminder(), api.disableReminder()]);
  assert.deepEqual([...scheduled], ['unrelated']);
  assert.equal(await api.enableReminder(), true);
  assert.equal(await api.enableReminder(), true);
  assert.equal(prompts, 1);
  assert.equal(scheduled.size, 2);
  assert.equal(await api.reminderActive(), true);
  granted = false;
  assert.equal(await api.reminderActive(), false);
  await api.disableReminder();
  assert.deepEqual([...scheduled], ['unrelated']);
});

test('Android defers notifications until use and respects a muted reminder channel', async () => {
  let loaded = false;
  const api = adapter('device', {
    'react-native': { Platform: { OS: 'android' } },
    './domain': { dateKey },
    'expo-calendar': {},
    'expo-calendar/legacy': {},
    'expo-file-system': {},
    'expo-sharing': {},
    get 'expo-notifications'() {
      loaded = true;
      return {
        AndroidImportance: { LOW: 2, NONE: 0 },
        getPermissionsAsync: async () => ({ granted: true }),
        getNotificationChannelAsync: async () => ({ importance: 0 }),
        setNotificationChannelAsync: async () => ({ importance: 0 }),
      };
    },
  });
  assert.equal(loaded, false);
  assert.equal(await api.enableReminder(), false);
  assert.equal(loaded, true);
  assert.equal(await api.reminderActive(), false);
});

test('Markdown stays in cache and is removed even if sharing fails', async () => {
  let available = true,
    success = true,
    removed = 0;
  const writes: string[] = [];
  class File {
    exists = false;
    constructor(dir: string, name: string) {
      assert.equal(dir, 'cache');
      assert.match(name, /\.md$/);
    }
    create() {
      this.exists = true;
    }
    async write(text: string) {
      writes.push(text);
    }
    delete() {
      this.exists = false;
      removed++;
    }
  }
  const api = phone({
    'expo-file-system': { File, Paths: { cache: 'cache' } },
    'expo-sharing': {
      isAvailableAsync: async () => available,
      shareAsync: async () => {
        if (!success) throw new Error('share failed');
      },
    },
  });
  await api.shareMarkdown('# 雪');
  success = false;
  await assert.rejects(api.shareMarkdown('retry'), /share failed/);
  available = false;
  await assert.rejects(api.shareMarkdown('blocked'), /unavailable/);
  assert.deepEqual(writes, ['# 雪', 'retry']);
  assert.equal(removed, 2);
});

test('web preview has no native imports and releases its Markdown download', async () => {
  let file = new Blob(),
    released = '',
    downloaded = '';
  const web = adapter(
    'device.web',
    {},
    {
      document: {
        createElement: () => ({
          download: '',
          click() {
            downloaded = this.download;
          },
          remove() {},
        }),
        body: { appendChild() {} },
      },
      URL: {
        createObjectURL(blob: Blob) {
          file = blob;
          return 'blob:test';
        },
        revokeObjectURL(id: string) {
          released = id;
        },
      },
      setTimeout: (callback: () => void) => callback(),
    },
  );
  assert.deepEqual(Object.keys(web).sort(), Object.keys(phone({})).sort());
  assert.equal(web.native, false);
  assert.equal(await web.requestCalendar(), false);
  assert.equal(await web.enableReminder(), false);
  await assert.rejects(web.readCalendar(start, end), /phone/);
  await web.shareMarkdown('Snow ❄');
  assert.equal(await file.text(), 'Snow ❄');
  assert.equal(released, 'blob:test');
  assert.match(downloaded, /\.md$/);
});
