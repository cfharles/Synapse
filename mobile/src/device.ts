import { Platform } from 'react-native';
import * as Calendar from 'expo-calendar';
import { createEventInCalendarAsync } from 'expo-calendar/legacy';
import type { NotificationPermissionsStatus } from 'expo-notifications';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { dateKey } from './domain';

export const native = true;

export type Appointment = {
  id: string;
  title: string;
  date: string;
  time: string | null;
  durationMin: number;
  location: string;
};

export type CalendarInput = Omit<Appointment, 'id' | 'time'> & { time: string };

export async function calendarActive(): Promise<boolean> {
  return (await Calendar.getCalendarPermissions()).granted;
}

export async function requestCalendar(): Promise<boolean> {
  const permission = await Calendar.getCalendarPermissions();
  if (permission.granted || !permission.canAskAgain) return permission.granted;
  return (await Calendar.requestCalendarPermissions()).granted;
}

function localTime(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return two(date.getHours()) + ':' + two(date.getMinutes());
}

function eventDate(value: string | Date, allDay: boolean): Date {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(value + 'T00:00:00');
  }
  const date = new Date(value);
  // Android stores all-day events at UTC midnight, even in western time zones.
  if (allDay && Platform.OS === 'android') {
    return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  }
  return date;
}

export async function readCalendar(start: Date, end: Date): Promise<Appointment[]> {
  if (!(start < end)) throw new Error('Choose a valid calendar range.');
  if (!(await Calendar.getCalendarPermissions()).granted) {
    throw new Error('Allow calendar access in Settings to show appointments.');
  }
  const calendars = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
  if (!calendars.length) return [];

  // SDK 58's legacy iOS event reader logs event timestamps. Use listEvents,
  // with a margin on Android for the UTC dates of floating all-day events.
  const margin = Platform.OS === 'android' ? 86400000 : 0;
  const events = await Calendar.listEvents(calendars, new Date(+start - margin), new Date(+end + margin));
  const rows = new Map<string, Appointment>();
  for (const event of events) {
    // The iOS bridge spells this "cancelled" despite the JS enum.
    if (event.status === Calendar.EventStatus.CANCELED || String(event.status) === 'cancelled') continue;
    if (!event.startDate || !event.endDate) continue;
    const from = eventDate(event.startDate, event.allDay);
    const until = eventDate(event.endDate, event.allDay);
    if (!(from < until && from < end && until > start)) continue;

    // Keep the original start and duration. An overnight appointment should
    // match its local copy on either side of midnight.
    const id = [event.calendarId, event.id, +from].join(':');
    rows.set(id, {
      id,
      date: dateKey(from),
      title: event.title?.trim() || 'Untitled event',
      time: event.allDay ? null : localTime(from),
      durationMin: Math.max(1, Math.round((+until - +from) / 60000)),
      location: event.location?.trim() ?? '',
    });
  }
  return [...rows.values()].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.time ?? '').localeCompare(b.time ?? '') ||
      a.title.localeCompare(b.title),
  );
}

let editorOpen = false;

export async function addToCalendar(input: CalendarInput): Promise<boolean> {
  if (editorOpen) throw new Error('Finish the open calendar event first.');
  const { title, date, time, durationMin, location } = input;
  const startDate = new Date(date + 'T' + time + ':00');
  if (
    !title.trim() ||
    !Number.isFinite(+startDate) ||
    dateKey(startDate) !== date ||
    localTime(startDate) !== time ||
    !Number.isInteger(durationMin) ||
    durationMin <= 0 ||
    durationMin > 1440
  ) {
    throw new Error('Check the title, date, time and duration.');
  }
  // The legacy event editor supports adding a single event on iOS 17+
  // without requesting permission to read the user's calendars.
  editorOpen = true;
  try {
    const result = await createEventInCalendarAsync({
      title: title.trim(),
      location: location.trim(),
      startDate,
      endDate: new Date(+startDate + durationMin * 60000),
    });
    // Android returns "done" for both Save and Cancel. Never claim an unknown save.
    return result.action === Calendar.CalendarDialogResultActions.saved;
  } finally {
    editorOpen = false;
  }
}

const reminderId = 'synapse.daily-plan';
let pending = Promise.resolve();

// A disable action must win even when the OS is still granting permission.
function updateReminder<T>(work: () => Promise<T>): Promise<T> {
  const result = pending.then(work);
  pending = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

// Loading Expo's notification module also initializes push support. Defer it
// until a reminder is used, including the Expo Go development warnings.
const loadNotifications = () => import('expo-notifications');

function authorized(
  permission: NotificationPermissionsStatus,
  Notifications: typeof import('expo-notifications'),
) {
  return permission.granted || permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
}

export async function reminderActive(): Promise<boolean> {
  await pending;
  const Notifications = await loadNotifications();
  if (!authorized(await Notifications.getPermissionsAsync(), Notifications)) return false;
  if (Platform.OS === 'android') {
    const channel = await Notifications.getNotificationChannelAsync(reminderId);
    if (channel?.importance === Notifications.AndroidImportance.NONE) return false;
  }
  const requests = await Notifications.getAllScheduledNotificationsAsync();
  return requests.some((request) => request.identifier === reminderId);
}

async function scheduleReminder(): Promise<boolean> {
  const Notifications = await loadNotifications();
  if (Platform.OS === 'android') {
    const channel = await Notifications.setNotificationChannelAsync(reminderId, {
      name: 'Daily plan',
      importance: Notifications.AndroidImportance.LOW,
      sound: null,
      enableVibrate: false,
      showBadge: false,
    });
    if (channel?.importance === Notifications.AndroidImportance.NONE) return false;
  }
  let permission = await Notifications.getPermissionsAsync();
  if (!authorized(permission, Notifications) && permission.canAskAgain) {
    permission = await Notifications.requestPermissionsAsync({
      ios: { allowAlert: true, allowSound: false, allowBadge: false },
    });
  }
  if (!authorized(permission, Notifications)) return false;
  // Reusing the identifier replaces our own reminder. The OS follows local time.
  await Notifications.scheduleNotificationAsync({
    identifier: reminderId,
    content: { title: 'Synapse', body: 'Take a moment to plan your day.', sound: false },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DAILY,
      hour: 9,
      minute: 0,
      channelId: reminderId,
    },
  });
  return true;
}

export function enableReminder(): Promise<boolean> {
  return updateReminder(scheduleReminder);
}

export function disableReminder(): Promise<void> {
  return updateReminder(async () => {
    const Notifications = await loadNotifications();
    return Notifications.cancelScheduledNotificationAsync(reminderId);
  });
}

export async function shareMarkdown(text: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is unavailable on this device.');
  const file = new File(Paths.cache, 'Synapse-' + Date.now() + '.md');
  file.create();
  try {
    await file.write(text);
    await Sharing.shareAsync(file.uri, { mimeType: 'text/markdown', dialogTitle: 'Export Synapse' });
  } finally {
    if (file.exists) file.delete();
  }
}
