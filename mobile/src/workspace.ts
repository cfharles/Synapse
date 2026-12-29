import { isEntry, type Entry } from './domain.ts';
import { origin } from './endpoint.ts';

export type Theme = 'system' | 'light' | 'dark';
export type Workspace = {
  version: 1;
  name: string;
  theme: Theme;
  onboarded: boolean;
  calendar: boolean;
  reminders: boolean;
  gateway: string | null;
  entries: Entry[];
  draft: string;
};

export function fresh(): Workspace {
  return {
    version: 1,
    name: '',
    theme: 'system',
    onboarded: false,
    calendar: false,
    reminders: false,
    gateway: null,
    entries: [],
    draft: '',
  };
}

export function readWorkspace(raw: string | null): Workspace {
  if (raw === null) return fresh();
  const data = JSON.parse(raw);
  if (
    !data ||
    data.version !== 1 ||
    typeof data.name !== 'string' ||
    typeof data.onboarded !== 'boolean' ||
    typeof data.calendar !== 'boolean' ||
    typeof data.reminders !== 'boolean' ||
    typeof data.draft !== 'string' ||
    (data.gateway !== null && (typeof data.gateway !== 'string' || origin(data.gateway) !== data.gateway)) ||
    !['system', 'light', 'dark'].includes(data.theme) ||
    !Array.isArray(data.entries) ||
    !data.entries.every(isEntry) ||
    new Set(data.entries.map((e: Entry) => e.id)).size !== data.entries.length
  ) {
    throw new Error('Unrecognized workspace. No changes were made.');
  }
  return data;
}

// Persist changes serially. A slow draft write cannot overwrite a later save.
// Failed writes leave the last durable state authoritative, including its draft.
export function repository(initial: Workspace, persist: (json: string) => Promise<void>) {
  let current = initial;
  let queue = Promise.resolve();
  return (transform: (prev: Workspace) => Workspace) => {
    const next = queue.then(async () => {
      const proposed = transform(current);
      const json = JSON.stringify(proposed);
      readWorkspace(json);
      await persist(json);
      current = proposed;
      return proposed;
    });
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
}

export function markdown(entries: Entry[]) {
  return (
    [
      '# Synapse',
      ...entries.map((e) =>
        [
          '## ' + e.title.replace(/[\r\n]/g, ' '),
          [e.kind, e.createdAt.slice(0, 10), e.pinned ? 'Pinned' : ''].filter(Boolean).join(' · '),
          e.kind === 'task'
            ? `- [${e.done ? 'x' : ' '}] ${e.title}${e.due ? ' 📅 ' + e.due : ''} · ${e.priority}${e.waiting ? ' · Waiting' : ''}`
            : '',
          e.kind === 'event'
            ? [e.date, e.time, e.durationMin + ' min', e.location].filter(Boolean).join(' · ')
            : '',
          e.text !== e.title ? e.text : '',
          e.tags.map((tag) => '#' + tag).join(' '),
          e.links.map((link) => '[[' + link + ']]').join(' '),
          e.raw && e.raw !== e.text ? '### Original\n\n' + e.raw : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      ),
    ].join('\n\n') + '\n'
  );
}
