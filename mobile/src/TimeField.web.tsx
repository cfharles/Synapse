import React from 'react';
import { View } from 'react-native';
import type { TimeProps } from './TimeField';
import { T, styles, useColors, row } from './ui';

export default function TimeField({ name, mode, value, onChange }: TimeProps) {
  const c = useColors();
  return (
    <View style={{ ...row, gap: 8, justifyContent: 'space-between', minHeight: 48 }}>
      <T style={styles.bold}>{name}</T>
      <input
        aria-label={name}
        type={mode}
        value={value || ''}
        onChange={(e) => onChange(e.target.value || null)}
        style={{
          color: c.ink,
          background: c.bg,
          border: 'none',
          padding: 9,
          borderRadius: 10,
          fontSize: 16,
          maxWidth: '62%',
          colorScheme: c.dark ? 'dark' : 'light',
        }}
      />
    </View>
  );
}
