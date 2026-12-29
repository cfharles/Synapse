import React, { useState } from 'react';
import { Linking, View } from 'react-native';
import { type Connection, useSession } from './navigation';
import { fresh, markdown } from './workspace';
import * as device from './device';
import * as gpt from './gpt';
import {
  T,
  Screen,
  Button,
  Icon,
  Mark,
  Card,
  styles,
  useColors,
  row,
  Heading,
  Item,
  Line,
  Field,
  Options,
  Tile,
  type Glyph,
} from './ui';

function Brand() {
  return (
    <View style={{ ...row, gap: 9 }}>
      <Mark size={32} />
      <T style={styles.title}>Synapse</T>
    </View>
  );
}

export function Welcome() {
  const { open, finish } = useSession();
  const [busy, setBusy] = useState(false);
  return (
    <Screen
      hero
      footer={
        <>
          <Button
            title="Get started"
            icon="arrow-forward"
            onPress={() => open({ screen: 'Setup' })}
            disabled={busy}
          />
          <Button
            title="Try sample workspace"
            secondary
            disabled={busy}
            onPress={async () => {
              setBusy(true);
              await finish('', true);
              setBusy(false);
            }}
          />
        </>
      }
    >
      <Brand />
      <View style={{ minHeight: 184, flex: 0.7 }} />
      <T accessibilityRole="header" style={styles.large}>
        A home for{'\n'}your thoughts.
      </T>
      <T muted style={styles.intro}>
        Write it down once. Synapse turns a quick thought into a note, a task or a place on your calendar.
      </T>
      <View style={{ height: 6 }} />
      <View style={{ ...row, gap: 12 }}>
        <Tile icon="lock-closed-outline" />
        <T style={{ flex: 1, lineHeight: 22 }}>
          Private by default. Start offline and connect only what you choose.
        </T>
      </View>
    </Screen>
  );
}

function Connections() {
  const { open, ws, reminder, calendar } = useSession();
  const go = (kind: Connection) => () => open({ screen: 'Connect', kind });
  return (
    <Card style={{ paddingVertical: 4 }}>
      <Item
        title="Calendar"
        icon="calendar-outline"
        subtitle="See appointments in your plan"
        detail={ws.calendar ? (calendar ? 'On' : 'Check') : undefined}
        onPress={go('Calendar')}
      />
      <Line />
      <Item
        title="Daily reminder"
        icon="notifications-outline"
        subtitle="A quiet nudge at 9 AM"
        detail={ws.reminders ? (reminder ? 'On' : 'Check') : undefined}
        onPress={go('Daily reminder')}
      />
      <Line />
      <Item
        title="GPT"
        icon="sparkles-outline"
        subtitle="Organize a capture with OpenAI"
        detail={ws.gateway ? 'Linked' : undefined}
        onPress={go('GPT')}
      />
    </Card>
  );
}

export function Setup() {
  const { back, ws, change, finish } = useSession();
  const [name, setName] = useState(ws.name),
    [busy, setBusy] = useState(false);
  return (
    <Screen
      title="Welcome"
      back={busy ? undefined : back}
      footer={
        <Button
          title="Continue to Today"
          disabled={busy}
          onPress={async () => {
            setBusy(true);
            await finish(name, false);
            setBusy(false);
          }}
        />
      }
    >
      <T style={styles.heading}>Make it yours</T>
      <Field
        label="First name (optional)"
        placeholder="How should we greet you?"
        value={name}
        textContentType="givenName"
        maxLength={32}
        onChangeText={(v) => {
          setName(v);
          void change({ name: v });
        }}
      />
      <T style={[styles.title, { marginTop: 16 }]}>Connect what you use</T>
      <T muted style={styles.intro}>
        Every connection is optional. You can change these anytime in Settings.
      </T>
      <Connections />
      <T muted style={styles.small}>
        Your phone keeps its own library. Changes here won’t update your desktop vault.
      </T>
    </Screen>
  );
}

const descriptions: Record<Connection, [Glyph, string, string]> = {
  Calendar: [
    'calendar-outline',
    'See your day in one place',
    'Synapse reads events from your device calendars, including accounts already linked to your phone. The system may ask for full access. We only display appointments for the days you view. We don’t save them, send them to GPT or change your calendar automatically.',
  ],
  'Daily reminder': [
    'notifications-outline',
    'Start the day with a plan',
    'Allow a local notification every morning at 9 AM. It says “Take a moment to plan your day.” Your notes and appointments stay off the lock screen.',
  ],
  GPT: [
    'sparkles-outline',
    'A second look with GPT',
    'Connect your private Synapse gateway to use OpenAI for filing. Only captures you explicitly send, their filing mode and your time zone go to the gateway and OpenAI. Your library and device calendar stay here. You review each result before saving.',
  ],
};

export function Connect({ kind }: { kind: Connection }) {
  const c = useColors(),
    { back, ws, change, notice, refresh, reminder, calendar: calendarAccess } = useSession();
  const [host, setHost] = useState(''),
    [token, setToken] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const calendar = kind === 'Calendar',
    ai = kind === 'GPT';
  const linked = ai ? !!ws.gateway : calendar ? ws.calendar : ws.reminders;
  const [icon, heading, detail] = descriptions[kind];
  async function action() {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      let ok = false;
      if (ai) {
        if (linked) await gpt.disconnect();
        const gateway = linked ? null : await gpt.connect(host.trim(), token);
        ok = await change({ gateway });
        if (!ok && gateway) await gpt.disconnect();
      } else if (calendar) {
        if (!linked && !(await device.requestCalendar()))
          throw new Error(
            'Calendar access is off. Allow full calendar access in system settings or keep using Synapse offline.',
          );
        ok = await change({ calendar: !linked });
      } else {
        if (linked) await device.disableReminder();
        else if (!(await device.enableReminder()))
          throw new Error('Notifications are off. Allow alerts in system settings to use a daily reminder.');
        ok = await change({ reminders: !linked });
        if (!ok && !linked) await device.disableReminder();
      }
      refresh();
      if (ok) {
        back();
        notice(kind + (linked ? ' disconnected' : ai ? ' gateway connected' : ' enabled'));
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      setError(
        /^(Calendar access is off|Notifications are off|Enter |Connection refused|Request limit|Could not verify|The gateway)/.test(
          msg,
        )
          ? msg
          : ai
            ? 'Couldn’t connect. Check the HTTPS address and Synapse token.'
            : 'Couldn’t update this connection. Check system settings.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen
      title={kind}
      back={busy ? undefined : back}
      footer={
        <>
          {device.native && (
            <Button
              title={
                busy
                  ? 'Please wait…'
                  : linked
                    ? 'Disconnect'
                    : ai
                      ? 'Verify & connect'
                      : calendar
                        ? 'Allow calendar access'
                        : 'Enable daily reminder'
              }
              icon={linked ? 'unlink-outline' : icon}
              disabled={busy}
              danger={linked}
              onPress={action}
            />
          )}
          <Button
            title={linked || !device.native ? 'Done' : 'Maybe later'}
            onPress={back}
            disabled={busy}
            secondary
          />
        </>
      }
    >
      <Tile icon={icon} />
      <T style={styles.heading}>{heading}</T>
      <T muted style={styles.intro}>
        {detail}
      </T>
      {!device.native ? (
        <Card>
          <T style={styles.intro}>
            Open Synapse on your phone to use this connection. The browser preview supports local filing only.
          </T>
        </Card>
      ) : ai ? (
        linked ? (
          <Card>
            <T selectable>{ws.gateway}</T>
          </Card>
        ) : (
          <>
            <T style={styles.small}>
              Use an HTTPS gateway you control. Verification sends the access token to this address. Keep your
              OpenAI API key on the server.
            </T>
            <Field
              label="Gateway address"
              value={host}
              editable={!busy}
              maxLength={240}
              onChangeText={setHost}
              placeholder="https://your-gateway.example.com"
              keyboardType="url"
              autoCapitalize="none"
            />
            <Field
              label="Synapse access token"
              secureTextEntry
              autoComplete="off"
              editable={!busy}
              autoCapitalize="none"
              maxLength={128}
              placeholder="Generated by your gateway"
              value={token}
              onChangeText={setToken}
            />
          </>
        )
      ) : (
        <>
          {linked && (
            <T style={styles.intro}>
              {calendar && !calendarAccess
                ? 'Calendar access is off. Restore full access in system settings to see appointments.'
                : !calendar && !reminder
                  ? 'The reminder is inactive. Check system settings, then reconnect.'
                  : 'Disconnect to stop using this connection. You can also revoke access in system settings.'}
            </T>
          )}
          {(linked || !!error) && (
            <Button
              title="Open system settings"
              secondary
              icon="open-outline"
              onPress={() => {
                Linking.openSettings().catch(() => setError('Open Settings on your phone to change access.'));
              }}
            />
          )}
        </>
      )}
      {!!error && (
        <T accessibilityRole="alert" style={{ color: c.danger }}>
          {error}
        </T>
      )}
    </Screen>
  );
}

export function Settings() {
  const { ws, open, change, notice } = useSession();
  const c = useColors();
  const samples = ws.entries.some((e) => e.id.startsWith('demo-'));
  return (
    <Screen spacing={5}>
      <T style={styles.heading}>Settings</T>
      <Card style={{ marginTop: 12, paddingVertical: 4 }}>
        <Item
          icon="person-outline"
          title={ws.name || 'Your name'}
          subtitle="Personalize your greeting"
          onPress={() => open({ screen: 'Profile' })}
        />
      </Card>
      <Heading title="Connections" />
      <Connections />
      <Heading title="Appearance" />
      <Options
        items={['system', 'light', 'dark'] as const}
        selected={ws.theme}
        change={(theme) => {
          void change({ theme });
        }}
      />
      <Heading title="Your data" />
      <Card style={{ paddingVertical: 4 }}>
        <Item title="Privacy" icon="shield-checkmark-outline" onPress={() => open({ screen: 'Privacy' })} />
        <Line />
        <Item
          title="Export Markdown"
          icon="share-outline"
          disabled={!ws.entries.length}
          subtitle="All entries, including original text"
          onPress={() => {
            device
              .shareMarkdown(markdown(ws.entries))
              .catch(() => notice('Couldn’t share the export. Try again on your device.'));
          }}
        />
        {samples && (
          <>
            <Line />
            <Item
              title="Remove samples"
              icon="layers-outline"
              onPress={() => open({ screen: 'Remove samples' })}
            />
          </>
        )}
        <Line />
        <Item
          title="Erase data"
          color={c.danger}
          icon="trash-outline"
          onPress={() => open({ screen: 'Erase data' })}
        />
      </Card>
      <T muted style={[styles.small, { textAlign: 'center', marginTop: 18 }]}>
        Synapse 1.0 · {device.native ? 'On this phone' : 'Browser preview'}
      </T>
    </Screen>
  );
}

export function Profile() {
  const { ws, change, back } = useSession();
  const [name, setName] = useState(ws.name),
    [busy, setBusy] = useState(false);
  return (
    <Screen
      title="Profile"
      back={busy ? undefined : back}
      footer={
        <Button
          title="Save"
          disabled={busy}
          onPress={async () => {
            setBusy(true);
            if (await change({ name: name.trim() })) back();
            setBusy(false);
          }}
        />
      }
    >
      <Field label="First name (optional)" value={name} onChangeText={setName} maxLength={32} />
    </Screen>
  );
}

export function Privacy() {
  const { back } = useSession();
  return (
    <Screen title="Privacy" back={back}>
      <T style={styles.heading}>Your library stays here.</T>
      <T style={styles.intro}>
        Synapse stores your name, draft, entries and settings{' '}
        {device.native ? 'in the app’s local database' : 'in this browser'}. It has no desktop sync or Synapse
        account. This storage has no separate app password. Protect your device and check your system backup
        settings.
      </T>
      <T style={styles.title}>Connected on your terms</T>
      <T style={styles.intro}>
        Device appointments are read into memory. Adding a local event opens your calendar editor. That copy
        follows your calendar account’s sync settings and stays there if you delete the Synapse entry.
        Reminders use a generic local notification.
      </T>
      <T style={styles.intro}>
        GPT is off by default. Your private gateway stores the OpenAI API key. The phone keeps a separate
        access token in secure storage. Connecting verifies the gateway. Only sending a capture shares its
        text, mode and time zone with the gateway and OpenAI, whose data policies apply.
      </T>
      <T style={styles.title}>Leaving Synapse</T>
      <T style={styles.intro}>
        Markdown exports include original captures. Share them only with trusted apps. Erasing data resets
        this workspace, cancels the daily reminder and removes the saved gateway token. External copies,
        earlier requests, backups and system permissions are unaffected.
      </T>
    </Screen>
  );
}

export function Reset({ samples }: { samples: boolean }) {
  const { back, ws, change, notice, tab } = useSession();
  const [busy, setBusy] = useState(false);
  async function erase() {
    if (busy) return;
    setBusy(true);
    try {
      if (samples) {
        if (await change((w) => ({ ...w, entries: w.entries.filter((e) => !e.id.startsWith('demo-')) }))) {
          back();
          notice('Sample entries removed');
        }
      } else {
        if (ws.reminders) await device.disableReminder();
        await gpt.disconnect();
        if (await change(() => fresh())) tab('Today');
      }
    } catch {
      notice('Couldn’t remove the connection. Please retry.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen
      title="Your data"
      back={busy ? undefined : back}
      footer={
        <>
          <Button
            title={samples ? 'Remove sample entries' : 'Erase this workspace'}
            danger
            disabled={busy}
            onPress={erase}
          />
          <Button title="Cancel" secondary onPress={back} disabled={busy} />
        </>
      }
    >
      <T style={styles.heading}>{samples ? 'Remove sample entries?' : 'Start over?'}</T>
      <T style={styles.intro}>
        {samples
          ? 'This also removes your edits to the samples. Entries you created yourself will stay.'
          : 'This deletes your entries, drafts and settings from this workspace and disconnects all services. Export your entries first if you need them. Copies saved to Calendar and other apps will remain.'}
      </T>
      <T style={styles.bold}>This can’t be undone.</T>
    </Screen>
  );
}
