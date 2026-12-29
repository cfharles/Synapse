import React, { createContext, useContext, useEffect, useRef } from 'react';
import {
  AccessibilityInfo,
  Animated,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextProps,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dateKey, type Kind } from './domain';

export const light = {
  dark: false,
  bg: '#f6f7fc',
  card: '#ffffff',
  ink: '#19243c',
  muted: '#5f6c82',
  faint: '#74839b',
  line: '#e3e8f2',
  blue: '#365fcd',
  tint: '#eaf0ff',
  danger: '#b33737',
  green: '#157a67',
  gold: '#ad611d',
};
export const dark = {
  dark: true,
  bg: '#121722',
  card: '#1c2433',
  ink: '#f1f5ff',
  muted: '#b6c3d9',
  faint: '#a3b2cc',
  line: '#303c51',
  blue: '#9fb7ff',
  tint: '#26365a',
  danger: '#ff9c99',
  green: '#70d9bf',
  gold: '#ffc78b',
};
export const Colors = createContext(light);
export const useColors = () => useContext(Colors);
export type Glyph = React.ComponentProps<typeof Ionicons>['name'];
export const glyph: Record<Kind, Glyph> = {
  thought: 'bulb-outline',
  note: 'document-text-outline',
  task: 'checkmark-circle-outline',
  event: 'calendar-outline',
};
export const label: Record<Kind, string> = { thought: 'Thought', note: 'Note', task: 'Task', event: 'Event' };
export const row: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
export const between: ViewStyle = { ...row, justifyContent: 'space-between' };
export const serif = Platform.select({ ios: 'Georgia', android: 'serif', default: 'Georgia, serif' });
export const styles = StyleSheet.create({
  heading: { fontSize: 34, lineHeight: 42, letterSpacing: -1.35, fontFamily: serif },
  large: { fontSize: 40, lineHeight: 46, letterSpacing: -1.6, fontFamily: serif },
  title: { fontSize: 19, letterSpacing: -0.55, fontWeight: '600' },
  bold: { fontWeight: '600', letterSpacing: -0.25 },
  small: { fontSize: 13, lineHeight: 19 },
  intro: { fontSize: 16, lineHeight: 24 },
  label: { fontSize: 11.5, letterSpacing: 1.15, textTransform: 'uppercase', fontWeight: '600' },
});
export function T({ style, muted, ...props }: TextProps & { muted?: boolean }) {
  const c = useColors();
  return (
    <Text
      {...props}
      style={[{ color: muted ? c.muted : c.ink, fontSize: 15.5, letterSpacing: -0.12 }, style]}
    />
  );
}
export function Art({ height = 280, opacity = 1 }: { height?: number; opacity?: number }) {
  const c = useColors();
  return (
    <Image
      accessibilityIgnoresInvertColors
      accessible={false}
      style={{ width: '100%', height, position: 'absolute', top: 0, opacity }}
      resizeMode="stretch"
      source={c.dark ? require('../assets/evening.png') : require('../assets/day.png')}
    />
  );
}
export function Mark({ size = 30 }: { size?: number }) {
  const c = useColors();
  return (
    <Image
      accessible={false}
      style={{ width: size, height: size }}
      source={c.dark ? require('../assets/mark-light.png') : require('../assets/mark.png')}
    />
  );
}
export function Icon({ name, size = 21, color }: { name: Glyph; size?: number; color?: string }) {
  const c = useColors();
  return (
    <Ionicons
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      name={name}
      size={size}
      color={color || c.ink}
    />
  );
}
export function Tap({
  onPress,
  children,
  style,
  disabled = false,
  selected,
  label,
  testID,
}: {
  onPress: () => void;
  children: React.ReactNode;
  style?: ViewStyle;
  disabled?: boolean;
  selected?: boolean;
  label?: string;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [style, { opacity: disabled ? 0.48 : pressed ? 0.58 : 1 }]}
    >
      {children}
    </Pressable>
  );
}
export function Tool({
  onPress,
  icon,
  label,
  filled = false,
  color,
}: {
  onPress: () => void;
  icon: Glyph;
  label: string;
  filled?: boolean;
  color?: string;
}) {
  const c = useColors();
  return (
    <Tap
      label={label}
      onPress={onPress}
      style={{
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: filled ? c.card + 'db' : 'transparent',
      }}
    >
      <Icon name={icon} color={color} />
    </Tap>
  );
}
export function Button({
  title,
  onPress,
  secondary = false,
  icon,
  disabled = false,
  danger = false,
}: {
  title: string;
  onPress: () => void;
  secondary?: boolean;
  icon?: Glyph;
  disabled?: boolean;
  danger?: boolean;
}) {
  const c = useColors();
  const color = secondary ? (danger ? c.danger : c.blue) : '#fff';
  return (
    <Tap
      onPress={onPress}
      disabled={disabled}
      label={title}
      style={{
        ...row,
        justifyContent: 'center',
        gap: 9,
        backgroundColor: secondary ? c.tint : danger ? '#b33737' : '#3e65e1',
        borderRadius: 16,
        minHeight: 52,
        paddingVertical: 13,
        paddingHorizontal: 18,
      }}
    >
      {icon && <Icon name={icon} color={color} size={19} />}
      <T style={[styles.bold, { color, fontSize: 16, textAlign: 'center', flexShrink: 1 }]}>{title}</T>
    </Tap>
  );
}
export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  const c = useColors();
  return (
    <View
      style={[
        {
          borderRadius: 21,
          padding: 17,
          backgroundColor: c.card,
          borderColor: c.line,
          borderWidth: StyleSheet.hairlineWidth,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
export function Field({ label, style, ...input }: TextInputProps & { label: string }) {
  const c = useColors();
  return (
    <View style={{ gap: 7 }}>
      <T style={styles.bold}>{label}</T>
      <TextInput
        autoCorrect={false}
        accessibilityLabel={label}
        placeholderTextColor={c.faint}
        selectionColor={c.blue}
        {...input}
        style={[
          {
            backgroundColor: c.card,
            color: c.ink,
            borderColor: c.line,
            borderWidth: 1,
            fontSize: 16,
            borderRadius: 14,
            minHeight: 50,
            paddingHorizontal: 14,
            paddingVertical: 12,
          },
          style,
        ]}
      />
    </View>
  );
}
export function Heading({
  title,
  action,
  onPress,
}: {
  title: string;
  action?: string;
  onPress?: () => void;
}) {
  const c = useColors();
  return (
    <View style={{ ...between, minHeight: 46, marginTop: 11 }}>
      <T accessibilityRole="header" style={styles.title}>
        {title}
      </T>
      {action && onPress && (
        <Tap label={action + ' · ' + title} onPress={onPress} style={{ ...row, gap: 4, minHeight: 44 }}>
          <T style={[styles.small, { color: c.blue, fontWeight: '500' }]}>{action}</T>
          <Icon name="chevron-forward" size={14} color={c.blue} />
        </Tap>
      )}
    </View>
  );
}
export function Options<V extends string>({
  items,
  selected,
  change,
}: {
  items: readonly V[];
  selected: V;
  change: (v: V) => void;
}) {
  const c = useColors();
  return (
    <View style={{ ...row, flexWrap: 'wrap', gap: 6 }}>
      {items.map((item) => (
        <Tap
          key={item}
          selected={item === selected}
          label={item}
          onPress={() => change(item)}
          style={{ minHeight: 44, justifyContent: 'center' }}
        >
          <View
            style={{
              backgroundColor: item === selected ? c.blue : c.card,
              borderWidth: 1,
              borderColor: item === selected ? c.blue : c.line,
              paddingVertical: 9,
              paddingHorizontal: 10,
              borderRadius: 22,
            }}
          >
            <T
              style={{
                fontWeight: '500',
                fontSize: 14,
                color: item === selected ? c.card : c.muted,
                textTransform: 'capitalize',
              }}
            >
              {item}
            </T>
          </View>
        </Tap>
      ))}
    </View>
  );
}
export function Line() {
  const c = useColors();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.line }} />;
}
export function Tile({ icon, color }: { icon: Glyph; color?: string }) {
  const c = useColors();
  const ink = color || c.blue;
  return (
    <View
      style={{
        backgroundColor: ink + '17',
        borderRadius: 13,
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={icon} color={ink} size={21} />
    </View>
  );
}
export function Item({
  title,
  subtitle,
  icon,
  onPress,
  color,
  detail,
  disabled = false,
}: {
  title: string;
  subtitle?: string;
  icon: Glyph;
  onPress: () => void;
  color?: string;
  detail?: string;
  disabled?: boolean;
}) {
  const c = useColors();
  return (
    <Tap
      label={[title, subtitle, detail].filter(Boolean).join(', ')}
      onPress={onPress}
      disabled={disabled}
      style={{ ...row, gap: 12, minHeight: 64, paddingVertical: 12 }}
    >
      <Tile icon={icon} color={color} />
      <View style={{ flex: 1, gap: 3 }}>
        <T style={[styles.bold, { color: color === c.danger ? c.danger : c.ink }]}>{title}</T>
        {subtitle && (
          <T muted style={styles.small}>
            {subtitle}
          </T>
        )}
      </View>
      {detail && <T style={{ fontSize: 13, color: c.green }}>{detail}</T>}
      <Icon name="chevron-forward" size={17} color={c.faint} />
    </Tap>
  );
}

export function Screen({
  title,
  back,
  children,
  footer,
  hero = false,
  spacing = 16,
}: {
  title?: string;
  back?: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  hero?: boolean | 'today';
  spacing?: number;
}) {
  const inset = useSafeAreaInsets(),
    c = useColors();
  // A titled panel without a back action is committing a change or awaiting
  // a permission result. Android must respect the same lock as the header.
  React.useLayoutEffect(() => {
    if (Platform.OS !== 'android' || !title || back) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [title, back]);
  const fade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (!active || reduced) return;
        fade.setValue(0.82);
        Animated.timing(fade, { toValue: 1, duration: 150, useNativeDriver: Platform.OS !== 'web' }).start();
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [fade]);
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Animated.View style={{ flex: 1, opacity: fade }}>
        {title && (
          <View
            style={{
              ...between,
              paddingHorizontal: 12,
              paddingTop: inset.top + 5,
              paddingBottom: 8,
              backgroundColor: c.bg,
            }}
          >
            {back ? <Tool label="Back" icon="chevron-back" onPress={back} /> : <View style={{ width: 44 }} />}
            <T accessibilityRole="header" style={[styles.bold, { fontSize: 17 }]}>
              {title}
            </T>
            <View style={{ width: 44 }} />
          </View>
        )}
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustContentInsets={false}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            flexGrow: 1,
            paddingTop: title ? 10 : inset.top + 12,
            paddingHorizontal: 20,
            paddingBottom: footer ? 26 : Math.max(26, inset.bottom + 10),
            gap: spacing,
          }}
        >
          {hero && (
            <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0 }}>
              <Art height={280 + inset.top} />
              {hero === 'today' && (
                <LinearGradient
                  start={{ x: 0, y: 0.5 }}
                  end={{ x: 1, y: 0.5 }}
                  colors={[c.bg + '96', c.bg + '72', c.bg + '00']}
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: 0,
                    right: 0,
                    height: 280 + inset.top,
                  }}
                />
              )}
            </View>
          )}
          {children}
        </ScrollView>
        {footer && (
          <View
            style={{
              padding: 18,
              gap: 10,
              paddingBottom: Math.max(14, inset.bottom + 6),
              backgroundColor: c.bg,
            }}
          >
            {footer}
          </View>
        )}
      </Animated.View>
    </KeyboardAvoidingView>
  );
}
export function dateAdd(offset: number, start = new Date()) {
  const d = new Date(start);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d;
}
export function dateLabel(value: string | null) {
  if (!value) return '';
  if (value === dateKey()) return 'Today';
  if (value === dateKey(dateAdd(1))) return 'Tomorrow';
  return new Date(value + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
export function clock(value: string | null) {
  if (!value) return 'All day';
  const [hh, mm] = value.split(':');
  const h = Number(hh);
  return `${h % 12 || 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`;
}
