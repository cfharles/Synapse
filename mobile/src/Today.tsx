import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { dateKey, rankedTasks, agendaForDay, type Entry } from './domain';
import { readCalendar, type Appointment } from './device';
import { useSession } from './navigation';
import {
  T,
  Screen,
  Button,
  Icon,
  Mark,
  Tap,
  Tool,
  Card,
  styles,
  useColors,
  row,
  between,
  Heading,
  clock,
  Line,
  dateAdd,
} from './ui';
import { Entries } from './Entries';

function useAgenda(day: string) {
  const { ws, revision } = useSession();
  const [result, set] = useState<{ day: string; rows: Appointment[]; error: boolean; version: number }>();
  useEffect(() => {
    let active = true;
    if (!ws.calendar) {
      set(undefined);
      return;
    }
    const start = new Date(day + 'T00:00:00');
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    readCalendar(start, end)
      .then((rows) => {
        if (active) set({ day, rows, error: false, version: revision });
      })
      .catch(() => {
        if (active) set({ day, rows: [], error: true, version: revision });
      });
    return () => {
      active = false;
    };
  }, [ws.calendar, day, revision]);
  const entries = agendaForDay(ws.entries, day);
  const external = ws.calendar && result?.day === day && revision === result.version ? result : null;
  const local = entries.filter((e) => e.kind === 'event');
  const appointments = (external?.rows || []).filter(
    (a) =>
      !local.some(
        (e) =>
          e.title === a.title &&
          e.date === a.date &&
          e.time === a.time &&
          e.durationMin === a.durationMin &&
          e.location === a.location,
      ),
  );
  const events = [...local, ...appointments].sort((a, b) =>
    (a.date === day ? a.time || '' : '').localeCompare(b.date === day ? b.time || '' : ''),
  );
  return {
    events,
    day,
    due: entries.filter((e) => e.kind === 'task'),
    error: external?.error,
    loading: ws.calendar && !external,
  };
}

function Schedule({ agenda }: { agenda: ReturnType<typeof useAgenda> }) {
  const { events, error, loading } = agenda,
    c = useColors(),
    { open } = useSession();
  return (
    <Card style={{ paddingVertical: 6 }}>
      {error && (
        <Tap onPress={() => open({ screen: 'Connect', kind: 'Calendar' })} style={{ paddingVertical: 12 }}>
          <T style={{ color: c.danger }}>Can’t read device appointments. Check Calendar access.</T>
        </Tap>
      )}
      {loading && (
        <T muted style={{ paddingVertical: 14 }}>
          Reading calendar…
        </T>
      )}
      {!events.length && !loading && (
        <T muted style={{ paddingVertical: 16 }}>
          {error ? 'No local events.' : 'No events scheduled.'}
        </T>
      )}
      {events.map((e, i) => {
        const local = 'kind' in e;
        const body = (
          <View style={{ ...row, gap: 12, minHeight: 63, paddingVertical: 12 }}>
            <T style={{ fontWeight: '500', fontSize: 13.5, width: 72, fontVariant: ['tabular-nums'] }}>
              {e.time && e.date && e.date < agenda.day ? 'Continues' : clock(e.time)}
            </T>
            <View
              style={{
                width: 3,
                minHeight: 32,
                borderRadius: 6,
                backgroundColor: local ? ['#7090ef', '#f3ab72', '#74bdaa'][i % 3] : c.faint,
              }}
            />
            <View style={{ flex: 1, gap: 4 }}>
              <T numberOfLines={2} style={{ fontWeight: '500' }}>
                {e.title}
              </T>
              <T muted numberOfLines={1} style={styles.small}>
                {[e.time ? e.durationMin + ' min' : 'All day', e.location, local ? '' : 'Calendar']
                  .filter(Boolean)
                  .join(' · ')}
              </T>
            </View>
            {local && <Icon name="chevron-forward" color={c.faint} size={15} />}
          </View>
        );
        return (
          <React.Fragment key={(local ? 'local:' : 'calendar:') + e.id}>
            {i !== 0 && <Line />}
            {local ? <Tap onPress={() => open({ screen: 'Detail', id: e.id })}>{body}</Tap> : body}
          </React.Fragment>
        );
      })}
    </Card>
  );
}

function focus(entries: Entry[]) {
  return rankedTasks(entries).filter((e) => !e.waiting);
}

export function Today() {
  const c = useColors(),
    { ws, open, tab } = useSession();
  const now = new Date(),
    hour = now.getHours(),
    agenda = useAgenda(dateKey(now));
  const tasks = focus(ws.entries).slice(0, 3);
  const recent = ws.entries.filter((e) => e.kind === 'note' || e.kind === 'thought').slice(0, 3);
  const greeting =
    hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return (
    <Screen spacing={2} hero="today">
      <View style={between}>
        <View style={{ ...row, gap: 8 }}>
          <Mark size={30} />
          <T style={styles.title}>Synapse</T>
        </View>
        <View style={{ ...row, gap: 8 }}>
          <Tool
            label="Daily brief"
            filled
            icon="partly-sunny-outline"
            onPress={() => open({ screen: 'Daily brief' })}
          />
          <Tool label="Search" filled icon="search-outline" onPress={() => tab('Library', 'Auto', true)} />
        </View>
      </View>
      <View style={{ marginTop: 18, gap: 6 }}>
        <T style={[styles.label, { color: c.ink, opacity: 0.8 }]}>
          {now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
        </T>
        <T
          accessibilityRole="header"
          style={[styles.heading, { maxWidth: '100%', textShadowColor: c.bg, textShadowRadius: 10 }]}
        >
          {greeting}
          {ws.name ? ', ' + ws.name : ''}
        </T>
      </View>
      <Tap
        label={ws.draft ? 'Continue draft' : 'New capture'}
        onPress={() => open({ screen: 'Capture' })}
        style={{
          ...row,
          marginTop: 58,
          marginBottom: 8,
          padding: 12,
          paddingLeft: 18,
          borderRadius: 22,
          backgroundColor: c.card,
          gap: 10,
          shadowColor: '#1a377c',
          shadowOffset: { width: 0, height: 5 },
          shadowOpacity: 0.09,
          shadowRadius: 14,
          elevation: 3,
        }}
      >
        <Icon name="create-outline" color={c.blue} size={24} />
        <T muted numberOfLines={1} style={{ fontSize: 16, flex: 1 }}>
          {ws.draft ? 'Continue your draft' : 'What’s on your mind?'}
        </T>
        <View style={{ borderRadius: 13, backgroundColor: c.tint, padding: 9 }}>
          <Icon name="arrow-up-outline" color={c.blue} size={20} />
        </View>
      </Tap>
      {!ws.entries.length && !ws.draft && (
        <Card style={{ marginTop: 14, gap: 9 }}>
          <T style={styles.title}>Start with a sentence</T>
          <T muted style={styles.intro}>
            Try “Send the project brief tomorrow” or “Lunch with Sam Friday at noon”. Review the details, then
            save.
          </T>
          <Button title="Capture your first idea" secondary onPress={() => open({ screen: 'Capture' })} />
        </Card>
      )}
      <Heading title="In focus" action="All tasks" onPress={() => tab('Library', 'Task')} />
      <Entries items={tasks} empty="No open tasks. Enjoy the breathing room." />
      <Heading title="Schedule" action="Plan" onPress={() => tab('Plan')} />
      <Schedule agenda={agenda} />
      {recent.length > 0 && (
        <>
          <Heading title="Recent ideas" action="Library" onPress={() => tab('Library')} />
          <Entries items={recent} />
        </>
      )}
    </Screen>
  );
}

export function Plan({ day, select }: { day: string; select: (date: string) => void }) {
  const c = useColors(),
    { open, ws } = useSession(),
    agenda = useAgenda(day);
  const date = new Date(day + 'T12:00:00');
  const days = Array.from({ length: 7 }, (_, i) => dateAdd(i - ((date.getDay() + 6) % 7), date));
  return (
    <Screen spacing={5}>
      <View style={between}>
        <T style={styles.heading}>Plan</T>
        <Tool
          label="New event"
          icon="add-outline"
          filled
          onPress={() => open({ screen: 'Capture', mode: 'Event', date: day })}
        />
      </View>
      <View style={{ ...between, marginVertical: 6 }}>
        <Tool label="Previous week" icon="chevron-back" onPress={() => select(dateKey(dateAdd(-7, date)))} />
        <Tap label="Jump to today" style={{ alignItems: 'center', gap: 4 }} onPress={() => select(dateKey())}>
          <T style={styles.bold}>{date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</T>
          <T style={[styles.small, { color: c.blue }]}>Jump to today</T>
        </Tap>
        <Tool label="Next week" icon="chevron-forward" onPress={() => select(dateKey(dateAdd(7, date)))} />
      </View>
      <View style={{ ...between, gap: 3 }}>
        {days.map((d) => {
          const key = dateKey(d),
            active = key === day,
            today = key === dateKey();
          const color = active ? c.card : today ? c.blue : c.ink;
          return (
            <Tap
              key={key}
              label={key}
              selected={active}
              onPress={() => select(key)}
              style={{
                alignItems: 'center',
                gap: 8,
                flex: 1,
                backgroundColor: active ? c.blue : today ? c.tint : c.card,
                borderRadius: 17,
                paddingVertical: 12,
              }}
            >
              <T style={{ color, fontSize: 12 }}>{d.toLocaleDateString('en-US', { weekday: 'short' })}</T>
              <T style={{ color, fontSize: 19, fontWeight: '600' }}>{d.getDate()}</T>
              <View
                style={{
                  width: 5,
                  height: 5,
                  borderRadius: 4,
                  backgroundColor: agendaForDay(ws.entries, key).length ? color : 'transparent',
                }}
              />
            </Tap>
          );
        })}
      </View>
      <Heading
        title={date.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'short' })}
      />
      <Schedule agenda={agenda} />
      <Heading
        title="Due"
        action="New task"
        onPress={() => open({ screen: 'Capture', mode: 'Task', date: day })}
      />
      <Entries items={agenda.due} empty="No deadlines on this day." />
      {!ws.calendar && (
        <View style={{ marginTop: 16 }}>
          <Button
            title="Connect Calendar"
            icon="calendar-outline"
            secondary
            onPress={() => open({ screen: 'Connect', kind: 'Calendar' })}
          />
        </View>
      )}
    </Screen>
  );
}

export function Brief() {
  const { ws, back } = useSession();
  const agenda = useAgenda(dateKey()),
    active = focus(ws.entries);
  const waiting = ws.entries.filter((e) => e.kind === 'task' && e.waiting && !e.done);
  const overdue = active.filter((e) => e.due && e.due < dateKey());
  return (
    <Screen title="Daily brief" back={back} spacing={6}>
      <T style={styles.heading}>{active.length ? 'First things first' : 'A clear list'}</T>
      <T muted style={styles.intro}>
        {active.length} open · {overdue.length} overdue · {waiting.length} waiting
      </T>
      {active.length > 0 && (
        <>
          <Heading title="Start here" />
          <Entries items={active.slice(0, 1)} />
        </>
      )}
      <Heading title="Today’s events" />
      <Schedule agenda={agenda} />
      {waiting.length > 0 && (
        <>
          <Heading title="Waiting on others" />
          <Entries items={waiting} />
        </>
      )}
    </Screen>
  );
}
