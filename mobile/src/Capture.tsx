import React, { useRef, useState, useCallback, useEffect, useLayoutEffect } from 'react';
import { AppState, BackHandler, View, TextInput, Keyboard } from 'react-native';
import { type Mode, parseCapture } from './domain';
import { organize } from './gpt';
import { useSession } from './navigation';
import { T, Screen, Button, Icon, Tap, Card, styles, useColors, row, between, glyph } from './ui';

const modes = ['Auto', 'Thought', 'Note', 'Task', 'Event'] as const;
const icons = ['sparkles-outline', glyph.thought, glyph.note, glyph.task, glyph.event] as const;

export default function Capture({ mode: initial = 'Auto', date }: { mode?: Mode; date?: string }) {
  const c = useColors(),
    { ws, change, open, back } = useSession();
  const [message, setMessage] = useState(ws.draft),
    [mode, setMode] = useState<Mode>(initial);
  const [ai, setAI] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const pending = useRef(false);
  const useAI = !!ws.gateway && ai;
  const lines = message.split(/\r?\n/).filter((s) => s.trim()).length;
  // Avoid rewriting the library on each keystroke. Always drain the last
  // edit before navigation so a timer can never restore an already saved draft.
  const dirty = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastWrite = useRef(Promise.resolve(true));
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    const draft = dirty.current;
    if (draft !== null) {
      dirty.current = null;
      const writing: Promise<boolean> = change({ draft }).then((ok) => {
        if (!ok && dirty.current === null && lastWrite.current === writing) dirty.current = draft;
        return ok;
      });
      lastWrite.current = writing;
    }
    return lastWrite.current;
  }, [change]);
  const leave = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    if (await flush()) back();
    pending.current = false;
  }, [flush, back]);
  useLayoutEffect(() => {
    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      void leave();
      return true;
    });
    return () => handler.remove();
  }, [leave]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void flush();
    });
    return () => {
      sub.remove();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [flush]);
  function edit(value: string) {
    if (pending.current) return;
    setError('');
    setMessage(value);
    dirty.current = value;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 200);
  }
  async function review() {
    if (pending.current || !lines) return;
    if (lines > 50) {
      setError('Review up to 50 items at once. Split this capture into smaller groups.');
      return;
    }
    pending.current = true;
    setBusy(true);
    setError('');
    Keyboard.dismiss();
    try {
      if (!(await flush())) {
        setError('Couldn’t save your draft. Check storage and retry.');
        return;
      }
      const drafts =
        useAI && ws.gateway ? await organize(ws.gateway, message, mode) : parseCapture(message, mode);
      if (drafts === null) {
        setAI(false);
        return;
      }
      if (drafts.length === 0) throw new Error();
      if (date)
        for (const d of drafts) {
          if (d.kind === 'event' && !d.date) d.date = date;
          if (d.kind === 'task' && !d.due) d.due = date;
        }
      open({ screen: 'Review', drafts });
    } catch {
      setError(
        'Couldn’t organize this capture. Your text is still here. Try again or review on this device.',
      );
      setAI(false);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Screen
      title="Capture"
      back={busy ? undefined : leave}
      footer={
        <>
          {!!error && (
            <T accessibilityRole="alert" style={{ color: c.danger }}>
              {error}
            </T>
          )}
          <Button
            title={busy ? 'Please wait…' : useAI ? 'Review sharing…' : 'Review'}
            disabled={!lines || busy}
            onPress={review}
            icon={useAI ? 'sparkles-outline' : 'arrow-forward'}
          />
        </>
      }
    >
      <View style={between}>
        {modes.map((item, i) => (
          <Tap
            key={item}
            selected={mode === item}
            label={item}
            disabled={busy}
            onPress={() => setMode(item)}
            style={{
              alignItems: 'center',
              gap: 6,
              flex: 1,
              paddingVertical: 9,
              borderRadius: 15,
              backgroundColor: item === mode ? c.tint : 'transparent',
            }}
          >
            <Icon name={icons[i]} color={mode === item ? c.blue : c.muted} size={22} />
            <T style={{ fontWeight: '500', fontSize: 12.5, color: mode === item ? c.blue : c.muted }}>
              {item}
            </T>
          </Tap>
        ))}
      </View>
      {!!date && <T muted>Default date · {date}</T>}
      <Card>
        <TextInput
          autoFocus
          editable={!busy}
          accessibilityLabel="Capture text"
          multiline
          maxLength={8000}
          placeholder="What’s on your mind?"
          placeholderTextColor={c.faint}
          textAlignVertical="top"
          style={{ fontSize: 19, lineHeight: 28, color: c.ink, minHeight: 140, maxHeight: 240, padding: 0 }}
          value={message}
          onChangeText={edit}
        />
        <View style={between}>
          <T muted style={styles.small}>
            {lines > 1 ? lines + ' items' : 'One item per line'}
          </T>
          <T muted style={styles.small}>
            {message.length} / 8000
          </T>
        </View>
      </Card>
      {ws.gateway && (
        <Tap
          disabled={busy}
          onPress={() => setAI(!ai)}
          selected={ai}
          label="Use GPT for this capture"
          style={{ ...row, gap: 12, minHeight: 48 }}
        >
          <Icon name="sparkles-outline" color={c.blue} />
          <T style={{ flex: 1 }}>Use GPT for this capture</T>
          <Icon name={ai ? 'toggle' : 'toggle-outline'} size={34} color={ai ? c.blue : c.muted} />
        </Tap>
      )}
      {useAI ? (
        <Card style={{ backgroundColor: c.tint, gap: 6 }}>
          <T style={styles.bold}>Share this capture with OpenAI?</T>
          <T style={styles.intro}>
            Sending shares all text above, the filing mode and your time zone through {ws.gateway}. OpenAI
            processes these to suggest titles, dates and categories. Check for private details before sending.
          </T>
        </Card>
      ) : (
        <View style={{ ...row, gap: 7 }}>
          <Icon name="lock-closed-outline" color={c.green} size={16} />
          <T muted style={styles.small}>
            Filed on this device
          </T>
        </View>
      )}
      <T muted style={styles.intro}>
        Try “Lunch with Mina tomorrow at noon” or “Send the sketches by Friday”. Use #tags and [[note titles]]
        to connect ideas.
      </T>
    </Screen>
  );
}
