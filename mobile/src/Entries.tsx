import React, { useMemo, useState } from 'react';
import { Platform, TextInput, View } from 'react-native';
import { type Entry, type Mode, dateKey, rankedTasks } from './domain';
import { useSession } from './navigation';
import { native, addToCalendar } from './device';
import {
  T,
  Screen,
  Button,
  Icon,
  Tap,
  Tool,
  Card,
  styles,
  useColors,
  row,
  between,
  glyph,
  label,
  clock,
  dateLabel,
  Line,
  Heading,
  Tile,
  Options,
} from './ui';

function info(e: Entry) {
  if (e.kind === 'task')
    return [
      e.done ? 'Completed' : e.waiting ? 'Waiting' : e.priority === 'high' ? 'High priority' : '',
      dateLabel(e.due),
    ]
      .filter(Boolean)
      .join(' · ');
  if (e.kind === 'event') return [dateLabel(e.date), clock(e.time), e.location].filter(Boolean).join(' · ');
  return e.tags.length
    ? e.tags.map((t) => '#' + t).join('  ')
    : e.text !== e.title
      ? e.text
      : dateLabel(dateKey(new Date(e.createdAt)));
}

export function Entries({ items, empty }: { items: Entry[]; empty?: string }) {
  const c = useColors(),
    { toggle, open } = useSession();
  if (!items.length)
    return empty ? (
      <Card>
        <T muted style={styles.intro}>
          {empty}
        </T>
      </Card>
    ) : null;
  return (
    <Card style={{ paddingVertical: 2, paddingLeft: 10 }}>
      {items.map((e, i) => {
        const task = e.kind === 'task',
          overdue = task && !e.done && e.due && e.due < dateKey();
        const subtitle = info(e);
        return (
          <React.Fragment key={e.id}>
            {i !== 0 && <Line />}
            <View style={{ ...row, gap: 5 }}>
              {task && (
                <Tool
                  label={(e.done ? 'Reopen ' : 'Complete ') + e.title}
                  icon={e.done ? 'checkmark-circle' : 'ellipse-outline'}
                  color={e.done ? c.green : e.priority === 'high' ? c.gold : c.faint}
                  onPress={() => toggle(e.id)}
                />
              )}
              <Tap
                label={e.title + (subtitle ? ', ' + subtitle : '')}
                onPress={() => open({ screen: 'Detail', id: e.id })}
                style={{
                  ...row,
                  gap: 12,
                  flex: 1,
                  minHeight: 65,
                  paddingVertical: 13,
                  paddingLeft: task ? 0 : 5,
                }}
              >
                {!task && (
                  <Tile
                    icon={glyph[e.kind]}
                    color={e.kind === 'thought' ? c.gold : e.kind === 'note' ? c.green : c.blue}
                  />
                )}
                <View style={{ flex: 1, gap: 4 }}>
                  <T
                    numberOfLines={2}
                    style={{
                      fontWeight: '500',
                      textDecorationLine: e.done ? 'line-through' : 'none',
                      color: e.done ? c.muted : c.ink,
                    }}
                  >
                    {e.title}
                  </T>
                  {!!subtitle && (
                    <T numberOfLines={1} muted style={[styles.small, overdue ? { color: c.danger } : {}]}>
                      {overdue ? 'Overdue · ' : ''}
                      {subtitle}
                    </T>
                  )}
                </View>
                {e.pinned && <Icon name="pin" size={16} color={c.blue} />}
              </Tap>
            </View>
          </React.Fragment>
        );
      })}
    </Card>
  );
}

export type LibraryState = {
  filter: Mode;
  search: boolean;
  query: string;
  count: number;
  group: 'Open' | 'Waiting' | 'Done';
};
export const libraryStart: LibraryState = {
  filter: 'Auto',
  search: false,
  query: '',
  count: 30,
  group: 'Open',
};
export function Library({ state, modify }: { state: LibraryState; modify: (s: LibraryState) => void }) {
  const { ws, open } = useSession(),
    c = useColors();
  const { filter, query, search, count, group } = state;
  const results = useMemo(() => {
    const words = query.toLowerCase().trim().split(/\s+/);
    const matches = ws.entries.filter((e) => {
      if (filter !== 'Auto' && label[e.kind] !== filter) return false;
      if (filter === 'Task' && (e.done ? 'Done' : e.waiting ? 'Waiting' : 'Open') !== group) return false;
      const text = [e.title, e.text, e.raw, e.location, ...e.tags.map((t) => '#' + t), ...e.links]
        .join(' ')
        .toLowerCase();
      return words.every((w) => text.includes(w));
    });
    if (filter === 'Task' && group !== 'Done') return rankedTasks(matches);
    return matches.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }, [ws.entries, query, filter, group]);
  const options = ['All', 'Thought', 'Note', 'Task', 'Event'] as const;
  return (
    <Screen spacing={12}>
      <View style={between}>
        <T style={styles.heading}>Library</T>
        <Tool label="New entry" icon="add" filled onPress={() => open({ screen: 'Capture', mode: filter })} />
      </View>
      <View
        style={{
          ...row,
          gap: 10,
          backgroundColor: c.card,
          borderRadius: 15,
          paddingHorizontal: 14,
          borderWidth: 1,
          borderColor: c.line,
        }}
      >
        <Icon name="search" color={c.muted} size={19} />
        <TextInput
          autoFocus={search}
          accessibilityLabel="Search library"
          placeholder="Search titles, text or #tags"
          value={query}
          autoCorrect={false}
          returnKeyType="search"
          onChangeText={(query) => modify({ ...state, search: false, query, count: 30 })}
          placeholderTextColor={c.faint}
          style={{ minHeight: 49, fontSize: 16, color: c.ink, flex: 1 }}
        />
        {!!query && (
          <Tool icon="close-circle" label="Clear search" onPress={() => modify({ ...state, query: '' })} />
        )}
      </View>
      <Options
        items={options}
        selected={filter === 'Auto' ? 'All' : filter}
        change={(v) => modify({ ...state, filter: v === 'All' ? 'Auto' : v, count: 30, group: 'Open' })}
      />
      {filter === 'Task' && (
        <Options
          items={['Open', 'Waiting', 'Done'] as const}
          selected={group}
          change={(group) => modify({ ...state, group, count: 30 })}
        />
      )}
      <T muted style={styles.label}>
        {results.length} {results.length === 1 ? 'entry' : 'entries'}
      </T>
      <Entries
        items={results.slice(0, count)}
        empty={
          query
            ? 'Nothing matches this search. Try another word or filter.'
            : ws.entries.length
              ? 'No entries in this view yet.'
              : 'Save a thought, task, note or event to start your library.'
        }
      />
      {results.length > count && (
        <Button title="Show more" secondary onPress={() => modify({ ...state, count: count + 30 })} />
      )}
    </Screen>
  );
}

const normalized = (s: string) => s.toLowerCase().trim();
export function Detail({ entry: e }: { entry: Entry }) {
  const c = useColors(),
    { ws, change, open, back, toggle, notice, refresh, calendar } = useSession();
  // Before iOS 17 the system editor requires calendar access. Keep the
  // authorization request behind the existing connection explanation.
  const needsCalendar = Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) < 17 && !calendar;
  const [adding, setAdding] = useState(false);
  const links = new Set(e.links.map(normalized));
  const related = ws.entries.filter(
    (x) =>
      x.id !== e.id &&
      (links.has(normalized(x.title)) || x.links.some((l) => normalized(l) === normalized(e.title))),
  );
  async function add() {
    if (!e.date || !e.time || adding) return;
    setAdding(true);
    try {
      const saved = await addToCalendar({
        title: e.title,
        date: e.date,
        time: e.time,
        durationMin: e.durationMin,
        location: e.location,
      });
      refresh();
      if (saved) notice('Saved a copy to Calendar');
      else if (Platform.OS === 'android') notice('Check Calendar for your changes');
    } catch {
      notice('Couldn’t open the calendar editor. Check your calendar app and permissions.');
    } finally {
      setAdding(false);
    }
  }
  return (
    <Screen title={label[e.kind]} back={back}>
      <View style={between}>
        <Tile icon={glyph[e.kind]} />
        <View style={row}>
          <Tool
            icon={e.pinned ? 'pin' : 'pin-outline'}
            color={e.pinned ? c.blue : c.muted}
            label={e.pinned ? 'Unpin' : 'Pin'}
            onPress={() => {
              void change((w) => ({
                ...w,
                entries: w.entries.map((x) => (x.id === e.id ? { ...x, pinned: !x.pinned } : x)),
              }));
            }}
          />
          <Tool
            label="Edit"
            icon="pencil-outline"
            onPress={() => open({ screen: 'Review', drafts: [e], id: e.id })}
          />
          <Tool
            label="Delete"
            icon="trash-outline"
            color={c.danger}
            onPress={() => open({ screen: 'Delete', id: e.id })}
          />
        </View>
      </View>
      <T selectable style={styles.heading}>
        {e.title}
      </T>
      {e.kind === 'task' && (
        <Card style={{ gap: 14 }}>
          <T>
            {[e.priority + ' priority', e.waiting ? 'Waiting' : '', e.due ? 'Due ' + e.due : 'No due date']
              .filter(Boolean)
              .join(' · ')}
          </T>
          <Button
            title={e.done ? 'Reopen task' : 'Mark complete'}
            icon="checkmark-circle-outline"
            secondary
            onPress={() => toggle(e.id)}
          />
        </Card>
      )}
      {e.kind === 'event' && (
        <Card style={{ gap: 12 }}>
          <T style={styles.bold}>
            {e.date} · {clock(e.time)} · {e.durationMin} min
          </T>
          {!!e.location && <T selectable>{e.location}</T>}
          {native && (
            <>
              <Button
                title={needsCalendar ? 'Connect Calendar' : 'Add to Calendar'}
                icon="calendar-outline"
                disabled={adding}
                secondary
                onPress={needsCalendar ? () => open({ screen: 'Connect', kind: 'Calendar' }) : add}
              />
              <T muted style={styles.small}>
                {needsCalendar
                  ? 'This version of iOS needs calendar access to open the event editor. You can also keep this event in Synapse only.'
                  : 'Opens the calendar editor to save a separate copy. Later changes won’t sync.'}
              </T>
            </>
          )}
        </Card>
      )}
      {!!e.text && e.text !== e.title && (
        <T selectable style={{ fontSize: 18, lineHeight: 28 }}>
          {e.text}
        </T>
      )}
      {!!e.tags.length && (
        <T selectable style={{ color: c.blue }}>
          {e.tags.map((t) => '#' + t).join('   ')}
        </T>
      )}
      {!!e.links.length && (
        <T muted selectable>
          {e.links.map((t) => '[[' + t + ']]').join('   ')}
        </T>
      )}
      {!!related.length && (
        <View>
          <Heading title="Linked entries" />
          <Entries items={related} />
        </View>
      )}
      <Line />
      <T muted style={styles.small}>
        {e.id.startsWith('demo-') ? 'Sample entry · ' : ''}
        {new Date(e.createdAt).toLocaleString()}
      </T>
      {e.raw !== e.text && !!e.raw && (
        <View style={{ gap: 7 }}>
          <T muted style={styles.label}>
            Original capture
          </T>
          <T selectable muted style={styles.intro}>
            {e.raw}
          </T>
        </View>
      )}
    </Screen>
  );
}

export function Delete({ entry }: { entry: Entry }) {
  const { change, back, tab, notice } = useSession();
  const [busy, setBusy] = useState(false);
  return (
    <Screen
      title="Delete entry"
      back={busy ? undefined : back}
      footer={
        <>
          <Button
            danger
            title="Delete entry"
            disabled={busy}
            onPress={async () => {
              setBusy(true);
              if (await change((w) => ({ ...w, entries: w.entries.filter((e) => e.id !== entry.id) }))) {
                tab('Library');
                notice('Entry deleted');
              }
              setBusy(false);
            }}
          />
          <Button title="Cancel" disabled={busy} secondary onPress={back} />
        </>
      }
    >
      <T style={styles.heading}>Delete “{entry.title}”?</T>
      <T style={styles.intro}>
        This removes the entry from your library. Copies saved elsewhere won’t change. This can’t be undone.
      </T>
    </Screen>
  );
}
