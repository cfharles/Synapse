import React, { useRef, useState } from 'react';
import { Keyboard, ScrollView, Switch, TextInput, View } from 'react-native';
import { useSession } from './navigation';
import { readCalendar, type Appointment } from './device';
import { validateDraft, overlaps, type Draft } from './domain';
import TimeField from './TimeField';
import {
  Button,
  Card,
  Field,
  Icon,
  Line,
  Options,
  Screen,
  T,
  Tap,
  between,
  glyph,
  label,
  row,
  styles,
  useColors,
} from './ui';

type Props = {
  drafts: Draft[];
  back: () => void;
  save: (drafts: Draft[]) => Promise<boolean>;
  editing?: boolean;
};

// Keep partially typed numbers and separators intact until the user saves.
type Form = Omit<Draft, 'durationMin' | 'tags' | 'links'> & {
  durationMin: string;
  tags: string;
  links: string;
};

function formFor(d: Draft): Form {
  return {
    ...d,
    text: d.text === d.title ? '' : d.text,
    durationMin: d.durationMin > 0 ? String(d.durationMin) : '',
    tags: d.tags.join(', '),
    links: d.links.join('\n'),
    question: validateDraft(d) ? null : d.question,
  };
}

function draftFor(f: Form, original: Draft): Draft {
  const tags = f.tags.split(/[,\n]|\s+(?=#)/).map((s) => s.trim().replace(/^#+/, '').toLowerCase());
  const links = f.links.split('\n').map((s) =>
    s
      .trim()
      .replace(/^\[\[(.+)\]\]$/, '$1')
      .trim(),
  );
  return {
    ...f,
    question: null,
    text: !f.text && original.text === original.title ? f.title.trim() : f.text,
    tags: f.tags === original.tags.join(', ') ? original.tags : [...new Set(tags.filter(Boolean))],
    links: f.links === original.links.join('\n') ? original.links : [...new Set(links.filter(Boolean))],
    durationMin: /^\d+$/.test(f.durationMin.trim()) ? Number(f.durationMin) : 0,
  };
}

function Schedule({ form: f, change }: { form: Form; change: (patch: Partial<Form>) => void }) {
  const c = useColors();
  if (f.kind === 'task')
    return (
      <Card style={{ paddingVertical: 8, gap: 6 }}>
        <TimeField name="Due date" mode="date" optional value={f.due} onChange={(due) => change({ due })} />
        <Line />
        <View style={{ gap: 6, paddingVertical: 6 }}>
          <T style={styles.bold}>Priority</T>
          <Options
            items={['low', 'normal', 'high'] as const}
            selected={f.priority}
            change={(priority) => change({ priority })}
          />
        </View>
        <Line />
        <View style={{ ...between, minHeight: 48, gap: 12 }}>
          <T style={[styles.bold, { flexShrink: 1 }]}>Waiting on someone</T>
          <Switch
            accessibilityLabel="Waiting on someone"
            value={f.waiting}
            trackColor={{ true: c.blue, false: c.dark ? '#65728b' : '#bec8db' }}
            ios_backgroundColor={c.dark ? '#65728b' : '#bec8db'}
            onValueChange={(waiting) => change({ waiting })}
          />
        </View>
      </Card>
    );
  if (f.kind !== 'event') return null;
  return (
    <Card style={{ paddingVertical: 8, gap: 4 }}>
      <TimeField name="Date" mode="date" value={f.date} onChange={(date) => change({ date })} />
      <Line />
      <TimeField name="Start time" mode="time" value={f.time} onChange={(time) => change({ time })} />
      <Line />
      <View style={{ ...row, minHeight: 48, gap: 10 }}>
        <Icon name="hourglass-outline" color={c.blue} />
        <T style={[styles.bold, { flex: 1 }]}>Duration</T>
        <TextInput
          accessibilityLabel="Duration in minutes"
          keyboardType="number-pad"
          inputMode="numeric"
          selectTextOnFocus
          value={f.durationMin}
          onChangeText={(durationMin) => change({ durationMin })}
          placeholder="—"
          placeholderTextColor={c.faint}
          style={{ fontSize: 16, minHeight: 44, width: 70, color: c.blue, textAlign: 'right' }}
        />
        <T muted>min</T>
      </View>
      <Line />
      <View style={{ ...row, minHeight: 48, gap: 10 }}>
        <Icon name="location-outline" color={c.blue} />
        <TextInput
          accessibilityLabel="Location"
          value={f.location}
          onChangeText={(location) => change({ location })}
          placeholder="Add a location"
          placeholderTextColor={c.faint}
          style={{ color: c.ink, fontSize: 16, flex: 1, minHeight: 44 }}
        />
      </View>
    </Card>
  );
}

function Overlap({ current, other }: { current: Draft; other: Draft[] }) {
  const c = useColors(),
    { ws, revision } = useSession();
  const [external, show] = useState<Appointment[]>([]);
  const { date, time, durationMin } = current;
  React.useEffect(() => {
    let valid = true;
    show([]);
    if (!ws.calendar || !date || !time) return;
    const start = new Date(date + 'T' + time + ':00');
    const timer = setTimeout(() => {
      readCalendar(start, new Date(+start + durationMin * 60000))
        .then((rows) => {
          if (valid) show(rows);
        })
        .catch(() => {});
    }, 250);
    return () => {
      valid = false;
      clearTimeout(timer);
    };
  }, [ws.calendar, date, time, durationMin, revision]);
  const id = 'id' in current ? current.id : null;
  const local = ws.entries.filter((e) => e.kind === 'event' && e.id !== id);
  const hits = overlaps(current, [...local, ...other.filter((e) => e.kind === 'event'), ...external]);
  if (!hits.length) return null;
  return (
    <T accessibilityRole="alert" style={{ color: c.gold }}>
      Overlaps {hits[0].title}
    </T>
  );
}

export default function Review({ drafts, back, save, editing = false }: Props) {
  const c = useColors();
  const [forms, setForms] = useState(() => drafts.map(formFor));
  const [active, setActive] = useState(0);
  const [showOriginal, setShowOriginal] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const submitting = useRef(false);
  const tabs = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const f = forms[active];
  const items = forms.map((form, i) => draftFor(form, drafts[i]));
  const problems = items.map(validateDraft);
  const question = problems[active] || f?.question;

  function change(patch: Partial<Form>) {
    if (submitting.current) return;
    setForms((current) =>
      current.map((form, i) => (i === active ? { ...form, ...patch, question: null } : form)),
    );
  }

  function switchTo(i: number) {
    Keyboard.dismiss();
    setActive(i);
    setShowOriginal(false);
  }

  async function submit() {
    if (submitting.current || !items.length) return;
    setFailed(false);
    const invalid = problems.findIndex(Boolean);
    if (invalid >= 0) {
      switchTo(invalid);
      setAttempt((n) => n + 1);
      return;
    }
    submitting.current = true;
    setSaving(true);
    Keyboard.dismiss();
    try {
      if (await save(items)) return;
    } catch {
      // Keep every unsaved field and avoid displaying internal errors.
    }
    submitting.current = false;
    setSaving(false);
    setFailed(true);
  }

  const action = items.length > 1 ? 'Save ' + items.length + ' items' : 'Save';
  const footer = (
    <>
      {failed && (
        <T accessibilityRole="alert" style={{ color: c.danger }}>
          Couldn’t save. Your edits are still here.
        </T>
      )}
      <Button title={saving ? 'Saving…' : action} onPress={submit} disabled={saving || !f} />
    </>
  );

  // Reset the scroll position and any native picker when jumping to an issue.
  return (
    <Screen
      key={active + '-' + attempt}
      title={editing ? 'Edit' : 'Review'}
      back={saving ? undefined : back}
      footer={footer}
    >
      {!f ? (
        <T muted>Nothing to review.</T>
      ) : (
        <View pointerEvents={saving ? 'none' : 'auto'} style={{ gap: 16 }}>
          {forms.length > 1 && (
            <ScrollView
              ref={tabs}
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: 8 }}
              onContentSizeChange={() =>
                tabs.current?.scrollTo({ x: Math.max(0, active * 162 - 28), animated: false })
              }
            >
              {forms.map((form, i) => (
                <Tap
                  key={i}
                  selected={i === active}
                  onPress={() => switchTo(i)}
                  style={{
                    width: 154,
                    borderRadius: 15,
                    padding: 12,
                    gap: 4,
                    backgroundColor: i === active ? c.tint : c.card,
                    borderWidth: 1,
                    borderColor: i === active ? c.blue : c.line,
                  }}
                >
                  <View style={{ ...row, gap: 6 }}>
                    <Icon
                      name={problems[i] ? 'alert-circle-outline' : glyph[form.kind]}
                      size={16}
                      color={problems[i] ? c.gold : c.blue}
                    />
                    <T style={[styles.small, { color: problems[i] ? c.gold : c.muted, flexShrink: 1 }]}>
                      {i + 1} of {forms.length} · {problems[i] ? 'Check' : label[form.kind]}
                    </T>
                  </View>
                  <T numberOfLines={1} style={styles.bold}>
                    {form.title.trim() || 'Untitled'}
                  </T>
                </Tap>
              ))}
            </ScrollView>
          )}
          <Card style={{ padding: 4, ...row, alignItems: 'stretch' }}>
            {(['thought', 'note', 'task', 'event'] as const).map((kind) => {
              const selected = kind === f.kind;
              const color = selected ? c.blue : c.muted;
              return (
                <Tap
                  key={kind}
                  label={label[kind]}
                  selected={selected}
                  onPress={() => change({ kind })}
                  style={{
                    flex: 1,
                    minHeight: 60,
                    paddingVertical: 8,
                    gap: 4,
                    borderRadius: 17,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: selected ? c.tint : c.card,
                  }}
                >
                  <Icon name={glyph[kind]} color={color} size={20} />
                  <T style={[styles.small, styles.bold, { color }]}>{label[kind]}</T>
                </Tap>
              );
            })}
          </Card>
          {question && (
            <View style={{ ...row, gap: 8 }}>
              <Icon name="help-circle-outline" color={c.gold} />
              <T accessibilityLiveRegion="polite" style={{ flex: 1, color: c.gold }}>
                {question}
              </T>
            </View>
          )}
          <Field
            label="Title"
            placeholder="Give it a title"
            value={f.title}
            onChangeText={(title) => change({ title })}
          />
          <Schedule form={f} change={change} />
          {f.kind === 'event' && !problems[active] && (
            <Overlap current={items[active]} other={items.filter((_, i) => i !== active)} />
          )}
          <Field
            label="Notes"
            value={f.text}
            placeholder="Add details"
            multiline
            autoCorrect
            style={{ minHeight: 90, textAlignVertical: 'top' }}
            onChangeText={(text) => change({ text })}
          />
          <Field
            label="Tags"
            value={f.tags}
            placeholder="Separate tags with commas"
            autoCapitalize="none"
            onChangeText={(tags) => change({ tags })}
          />
          <Field
            label="Linked notes"
            value={f.links}
            placeholder="One note title per line"
            multiline
            style={{ textAlignVertical: 'top' }}
            onChangeText={(links) => change({ links })}
          />
          {!!f.raw && (
            <View style={{ gap: 6 }}>
              <Tap onPress={() => setShowOriginal(!showOriginal)} style={{ ...row, minHeight: 44, gap: 6 }}>
                <Icon name={showOriginal ? 'chevron-down' : 'chevron-forward'} size={16} color={c.muted} />
                <T muted style={styles.bold}>
                  Original capture
                </T>
              </Tap>
              {showOriginal && (
                <T selectable muted style={styles.intro}>
                  {f.raw}
                </T>
              )}
            </View>
          )}
        </View>
      )}
    </Screen>
  );
}
