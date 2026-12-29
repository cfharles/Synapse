import React, { useState } from 'react';
import { dateKey } from './domain';
import Picker from '@react-native-community/datetimepicker';
import { Platform, View } from 'react-native';
import { Tap, T, Icon, row, styles, useColors, Tool, clock } from './ui';

export type TimeProps = {
  name: string;
  mode: 'date' | 'time';
  value: string | null;
  onChange: (v: string | null) => void;
  optional?: boolean;
};
export default function TimeField({ name, mode, value, onChange, optional }: TimeProps) {
  const [open, setOpen] = useState(false);
  const c = useColors();
  const isDate = mode === 'date';
  // A time-only control must not inherit a missing hour on today's DST transition.
  const current = value ? new Date(isDate ? value + 'T12:00:00' : '2024-01-15T' + value + ':00') : new Date();
  if (!isDate) current.setFullYear(2024, 0, 15);
  const format = (d: Date) => (isDate ? dateKey(d) : d.toTimeString().slice(0, 5));
  const [chosen, setChosen] = useState(current);
  const display = value
    ? isDate
      ? current.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
      : clock(value)
    : 'Choose';
  return (
    <View>
      <View style={row}>
        <Tap
          label={name + ', ' + display}
          onPress={() => {
            setChosen(current);
            setOpen(!open);
          }}
          style={{ ...row, gap: 10, flex: 1, minHeight: 48 }}
        >
          <Icon name={isDate ? 'calendar-outline' : 'time-outline'} color={c.blue} />
          <T style={styles.bold}>{name}</T>
          <T style={{ color: c.blue, marginLeft: 'auto', textAlign: 'right', flexShrink: 1 }}>{display}</T>
        </Tap>
        {optional && value && (
          <Tool icon="close-circle-outline" label="Clear date" onPress={() => onChange(null)} />
        )}
      </View>
      {open && (
        <Picker
          mode={mode}
          value={chosen}
          themeVariant={c.dark ? 'dark' : 'light'}
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          onDismiss={() => setOpen(false)}
          onValueChange={(_, date) => {
            if (Platform.OS === 'android') {
              onChange(format(date));
              setOpen(false);
            } else setChosen(date);
          }}
        />
      )}
      {open && Platform.OS === 'ios' && (
        <View style={{ ...row, justifyContent: 'flex-end', gap: 20 }}>
          <Tap onPress={() => setOpen(false)} style={{ minHeight: 44, justifyContent: 'center' }}>
            <T muted>Cancel</T>
          </Tap>
          <Tap
            onPress={() => {
              onChange(format(chosen));
              setOpen(false);
            }}
            style={{ minHeight: 44, justifyContent: 'center' }}
          >
            <T style={{ color: c.blue }}>Set {name.toLowerCase()}</T>
          </Tap>
        </View>
      )}
    </View>
  );
}
