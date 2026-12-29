import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Keyboard, Platform, useColorScheme, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import * as store from './src/store';
import * as device from './src/device';
import * as gpt from './src/gpt';
import { makeEntry, examples, dateKey, type Draft, type Mode } from './src/domain';
import { readWorkspace, repository, type Workspace } from './src/workspace';
import { type Tab, type Page, type Model, type Change, Session, useSession } from './src/navigation';
import {
  Screen,
  T,
  Colors,
  light,
  dark,
  Icon,
  Mark,
  Button,
  Tap,
  row,
  styles,
  type Glyph,
  useColors,
} from './src/ui';
import { Welcome, Setup, Settings, Profile, Connect, Privacy, Reset } from './src/Settings';
import { Today, Plan, Brief } from './src/Today';
import { Delete, Detail, Library, libraryStart } from './src/Entries';
import Review from './src/Review';
import Capture from './src/Capture';

type Save = (drafts: Draft[], id?: string) => Promise<boolean>;
const tabs = [
  ['Today', 'sunny'],
  ['Plan', 'calendar'],
  ['Capture', 'add'],
  ['Library', 'layers'],
  ['Settings', 'settings'],
] as const;

function TabBar({ active }: { active: Tab }) {
  const inset = useSafeAreaInsets(),
    c = useColors(),
    { tab, open } = useSession();
  return (
    <View
      style={{
        ...row,
        backgroundColor: c.card,
        borderTopWidth: 1,
        borderTopColor: c.line,
        paddingHorizontal: 5,
        paddingTop: 7,
        paddingBottom: Math.max(9, inset.bottom),
      }}
    >
      {tabs.map(([name, icon]) => {
        const selected = name === active,
          color = selected ? c.blue : c.muted;
        if (name === 'Capture')
          return (
            <Tap
              key={name}
              label="Capture"
              style={{ flex: 1, alignItems: 'center' }}
              onPress={() => open({ screen: 'Capture' })}
            >
              <View
                style={{
                  width: 50,
                  height: 50,
                  borderRadius: 19,
                  backgroundColor: '#3e65e1',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon name="add" size={29} color="#fff" />
              </View>
            </Tap>
          );
        return (
          <Tap
            key={name}
            label={name}
            selected={selected}
            onPress={() => tab(name)}
            style={{ flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: 4 }}
          >
            <Icon name={(selected ? icon : icon + '-outline') as Glyph} color={color} size={22} />
            <T style={{ fontWeight: selected ? '600' : '500', fontSize: 11.5, color }}>{name}</T>
          </Tap>
        );
      })}
    </View>
  );
}

function Panel({ page, save }: { page: Page; save: Save }) {
  const { ws, back } = useSession();
  switch (page.screen) {
    case 'Setup':
      return <Setup />;
    case 'Profile':
      return <Profile />;
    case 'Privacy':
      return <Privacy />;
    case 'Daily brief':
      return <Brief />;
    case 'Erase data':
    case 'Remove samples':
      return <Reset samples={page.screen === 'Remove samples'} />;
    case 'Connect':
      return <Connect kind={page.kind} />;
    case 'Capture':
      return <Capture mode={page.mode} date={page.date} />;
    case 'Review':
      return (
        <Review
          drafts={page.drafts}
          back={back}
          editing={!!page.id}
          save={(drafts) => save(drafts, page.id)}
        />
      );
    case 'Detail':
    case 'Delete': {
      const entry = ws.entries.find((e) => e.id === page.id);
      if (!entry)
        return (
          <Screen title="Library" back={back}>
            <T>Entry removed</T>
          </Screen>
        );
      return page.screen === 'Detail' ? <Detail entry={entry} /> : <Delete entry={entry} />;
    }
  }
}

function WorkspaceApp({ initial }: { initial: Workspace }) {
  const [ws, set] = useState(initial);
  const [commit] = useState(() => repository(initial, store.write));
  const [active, setActive] = useState<Tab>('Today'),
    [pages, stack] = useState<Page[]>([]);
  const [day, select] = useState(dateKey()),
    [library, modify] = useState(libraryStart);
  const [message, setMessage] = useState(''),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [revision, bump] = useState(0),
    [reminder, setReminder] = useState(false);
  const [calendar, setCalendar] = useState(false);
  const [obscure, hide] = useState(false);
  const scheme = useColorScheme(),
    c = (ws.theme === 'system' ? scheme : ws.theme) === 'dark' ? dark : light;
  const insets = useSafeAreaInsets();
  const notice = useCallback((text: string) => {
    if (timer.current) clearTimeout(timer.current);
    setMessage(text);
    timer.current = setTimeout(() => setMessage(''), 3600);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const change = useCallback(
    async (patch: Change) => {
      try {
        const next = await commit((w) => (typeof patch === 'function' ? patch(w) : { ...w, ...patch }));
        set(next);
        return true;
      } catch {
        notice('Couldn’t save on this device. Check available storage and try again.');
        return false;
      }
    },
    [commit, notice],
  );

  const refresh = useCallback(() => bump((n) => n + 1), []);
  useEffect(() => {
    let today = dateKey();
    const tick = setInterval(() => {
      if (dateKey() !== today) {
        today = dateKey();
        refresh();
      }
    }, 30000);
    const sub = AppState.addEventListener('change', (state) => {
      if (device.native) hide(state !== 'active');
      if (state === 'active') refresh();
    });
    return () => {
      sub.remove();
      clearInterval(tick);
    };
  }, [refresh]);
  useEffect(() => {
    let valid = true;
    if (ws.calendar)
      device
        .calendarActive()
        .then((ok) => {
          if (valid) setCalendar(ok);
        })
        .catch(() => {
          if (valid) setCalendar(false);
        });
    else setCalendar(false);
    if (ws.reminders)
      device
        .reminderActive()
        .then((ok) => {
          if (valid) setReminder(ok);
        })
        .catch(() => {
          if (valid) setReminder(false);
        });
    else setReminder(false);
    return () => {
      valid = false;
    };
  }, [revision, ws.reminders, ws.calendar]);
  useEffect(() => {
    let valid = true;
    const url = ws.gateway;
    if (url)
      gpt
        .connected(url)
        .then((ok) => {
          if (valid && !ok) {
            notice('Reconnect your GPT gateway in Settings.');
            void change((w) => (w.gateway === url ? { ...w, gateway: null } : w));
          }
        })
        .catch(() => {
          if (valid) notice('Unlock your device to check GPT.');
        });
    return () => {
      valid = false;
    };
  }, [revision, ws.gateway, notice, change]);

  function open(page: Page) {
    Keyboard.dismiss();
    setMessage('');
    // Ignore double taps that target the same panel.
    stack((p) => (p.at(-1)?.screen === page.screen && page.screen !== 'Detail' ? p : [...p, page]));
  }
  function back() {
    Keyboard.dismiss();
    setMessage('');
    stack((p) => p.slice(0, -1));
  }
  function tab(name: Tab, filter: Mode = 'Auto', search = false) {
    Keyboard.dismiss();
    setMessage('');
    stack([]);
    setActive(name);
    if (name === 'Library' || name === 'Today') modify({ ...libraryStart, filter, search });
    if (name === 'Plan' || name === 'Today') select(dateKey());
  }
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (pages.at(-1)?.screen === 'Capture') return false;
      if (pages.length) {
        back();
        return true;
      }
      if (active !== 'Today') {
        tab('Today');
        return true;
      }
      return false;
    });
    return () => handler.remove();
  }, [active, pages.length]);
  function feedback() {
    if (device.native) Haptics.selectionAsync().catch(() => {});
  }
  async function save(drafts: Draft[], id?: string) {
    const entries = drafts.map((d) => makeEntry(d, id || Crypto.randomUUID()));
    const ok = await change((w) =>
      id
        ? {
            ...w,
            entries: w.entries.map((e) =>
              e.id === id
                ? {
                    ...entries[0],
                    createdAt: e.createdAt,
                    pinned: e.pinned,
                    done: entries[0].kind === 'task' && e.done,
                  }
                : e,
            ),
          }
        : { ...w, draft: '', entries: [...entries, ...w.entries] },
    );
    if (!ok) return false;
    Keyboard.dismiss();
    feedback();
    if (id) back();
    else if (entries.length === 1) stack([{ screen: 'Detail', id: entries[0].id }]);
    else tab('Library');
    notice(
      id
        ? 'Changes saved'
        : entries.length === 1
          ? 'Saved to your library'
          : entries.length + ' entries saved',
    );
    return true;
  }
  const session: Model = {
    ws,
    change,
    open,
    back,
    tab,
    notice,
    refresh,
    revision,
    reminder,
    calendar,
    toggle(id) {
      void change((w) => ({
        ...w,
        entries: w.entries.map((e) => (e.id === id ? { ...e, done: !e.done } : e)),
      })).then((ok) => {
        if (ok) feedback();
      });
    },
    async finish(name, demo) {
      if (
        await change((w) => ({
          ...w,
          name: name.trim(),
          onboarded: true,
          entries: demo ? examples() : w.entries,
        }))
      ) {
        tab('Today');
        if (demo) notice('Remove the samples anytime in Settings');
      }
    },
  };
  const page = pages.at(-1),
    root = ws.onboarded && !page;
  return (
    <Colors.Provider value={c}>
      <Session.Provider value={session}>
        <StatusBar style={c.dark ? 'light' : 'dark'} />
        <View style={{ flex: 1, backgroundColor: c.dark ? '#090d16' : '#e2e8f4' }}>
          <View style={{ width: '100%', maxWidth: 560, alignSelf: 'center', flex: 1, backgroundColor: c.bg }}>
            {page ? (
              <Panel key={pages.length} page={page} save={save} />
            ) : !ws.onboarded ? (
              <Welcome />
            ) : active === 'Today' ? (
              <Today />
            ) : active === 'Plan' ? (
              <Plan day={day} select={select} />
            ) : active === 'Library' ? (
              <Library state={library} modify={modify} />
            ) : (
              <Settings />
            )}
            {root && <TabBar active={active} />}
            {!!message && (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  bottom: insets.bottom + (root ? 78 : 94),
                  alignSelf: 'center',
                  maxWidth: '91%',
                  backgroundColor: c.ink,
                  borderRadius: 16,
                  paddingHorizontal: 18,
                  paddingVertical: 13,
                }}
              >
                <T
                  accessibilityRole="alert"
                  accessibilityLiveRegion="polite"
                  style={{ color: c.card, fontSize: 14, fontWeight: '500' }}
                >
                  {message}
                </T>
              </View>
            )}
            {obscure && (
              <View
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: 0,
                  right: 0,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: c.bg,
                }}
              >
                <Mark size={60} />
              </View>
            )}
          </View>
        </View>
      </Session.Provider>
    </Colors.Provider>
  );
}

export default function App() {
  const [initial, show] = useState<Workspace>(),
    [failed, setFailed] = useState(false);
  async function boot() {
    setFailed(false);
    try {
      const first = readWorkspace(await store.read());
      // The iOS Keychain can outlive an installation.
      if (!first.gateway && device.native) await gpt.disconnect().catch(() => {});
      show(first);
    } catch {
      setFailed(true);
    }
  }
  useEffect(() => {
    void boot();
  }, []);
  return (
    <SafeAreaProvider>
      {initial ? (
        <WorkspaceApp initial={initial} />
      ) : (
        <View
          style={{
            flex: 1,
            backgroundColor: light.bg,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 18,
            padding: 32,
          }}
        >
          <Mark size={60} />
          {failed && (
            <>
              <T style={styles.title}>Couldn’t open your library</T>
              <T style={styles.intro}>
                Nothing was overwritten. Check device storage and try again. Keep the app installed to
                preserve your data.
              </T>
              <Button title="Try again" onPress={boot} />
            </>
          )}
        </View>
      )}
    </SafeAreaProvider>
  );
}
