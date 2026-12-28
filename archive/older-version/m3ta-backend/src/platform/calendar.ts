/**
 * Calendar days as plain "YYYY-MM-DD" strings in the student's own time zone. Working in day strings (not
 * timestamps) keeps "today", streaks and weeks right across midnight, time zones and daylight saving.
 */

export const DEFAULT_TIME_ZONE = 'UTC';

const formatters = new Map<string, Intl.DateTimeFormat>();

/** A zone the runtime knows, or null. Only plain IANA-looking names are tried. */
export function validTimeZone(name: string): string | null {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(name)) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return name;
  } catch {
    return null;
  }
}

/** The calendar day of an instant in a time zone. */
export function localDay(at: Date, timeZone: string): string {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    formatters.set(timeZone, format);
  }
  return format.format(at);
}

const atNoonUtc = (day: string): Date => new Date(`${day}T12:00:00Z`);

export function addDays(day: string, days: number): string {
  const d = atNoonUtc(day);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week containing `day`. */
export function mondayOf(day: string): string {
  const weekday = atNoonUtc(day).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

/** Last calendar day of the month containing `day`. */
export function endOfMonth(day: string): string {
  const d = atNoonUtc(`${day.slice(0, 7)}-01`);
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
}

/** The month `back` months before the one containing `day`, as "YYYY-MM". */
export function monthBack(day: string, back: number): string {
  const d = atNoonUtc(`${day.slice(0, 7)}-01`);
  d.setUTCMonth(d.getUTCMonth() - back, 1);
  return d.toISOString().slice(0, 7);
}

/** Whole days from a to b (b later is positive). */
export const daysBetween = (a: string, b: string): number => Math.round((atNoonUtc(b).getTime() - atNoonUtc(a).getTime()) / 86_400_000);

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

/** Minutes since midnight at an instant, on the wall clock of a time zone. */
export function localMinutes(at: Date, timeZone: string): number {
  let format = clockFormatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    clockFormatters.set(timeZone, format);
  }
  const parts = format.formatToParts(at);
  const part = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? '0');
  return part('hour') * 60 + part('minute');
}
