import type { Plan, PlanTask } from './types';

export const taskLabel = (task: PlanTask): string =>
  task.kind === 'questions' ? `${task.count} questions` : `${task.minutes} minutes ${task.kind === 'learn' ? 'learning' : 'revision'}`;

const escape = (text: string): string => text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Folds a line to 75 bytes, as the format asks, without splitting a character. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  return [...parts, current].join('\r\n ');
}

/** The plan as an iCalendar file (RFC 5545). Times carry no zone, so 8:00 stays 8:00 wherever it is opened. */
export function calendarFile(plan: Plan, now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const at = (date: string, time: string) => `${date.replaceAll('-', '')}T${time.replace(':', '')}00`;
  const events = plan.days.flatMap((day) =>
    day.sessions.flatMap((s) => [
      'BEGIN:VEVENT',
      `UID:${s.id}@m3talearn`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${at(day.date, s.start)}`,
      `DTEND:${at(day.date, s.end)}`,
      `SUMMARY:${escape(`Study: ${s.topic}`)}`,
      `DESCRIPTION:${escape(s.tasks.map(taskLabel).join('\n'))}`,
      `CATEGORIES:${escape(s.subject)}`,
      'END:VEVENT',
    ]),
  );
  return `${['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//M3taLearn//Study Planner//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...events, 'END:VCALENDAR'].map(fold).join('\r\n')}\r\n`;
}
