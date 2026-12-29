import type { Appointment, CalendarInput } from './device';
export type { Appointment, CalendarInput } from './device';

export const native = false;
export const calendarActive = async () => false;

export async function requestCalendar(): Promise<boolean> {
  return false;
}

export async function readCalendar(_start: Date, _end: Date): Promise<Appointment[]> {
  throw new Error('Open Synapse on your phone to connect a calendar.');
}

export async function addToCalendar(_input: CalendarInput): Promise<boolean> {
  return false;
}

export async function reminderActive(): Promise<boolean> {
  return false;
}

export async function enableReminder(): Promise<boolean> {
  return false;
}

export async function disableReminder(): Promise<void> {}

export async function shareMarkdown(text: string): Promise<void> {
  const file = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const link = document.createElement('a');
  link.download = 'Synapse-' + Date.now() + '.md';
  link.href = URL.createObjectURL(file);
  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    // Let the browser start reading the download before releasing the blob.
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
}
