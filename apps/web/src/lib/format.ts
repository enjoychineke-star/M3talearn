export const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 95 -> "1h 35m", 30 -> "30m" */
export function duration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h === 0 ? `${m}m` : `${h}h ${String(m).padStart(2, '0')}m`;
}

export const signed = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `\u2212${Math.abs(n)}` : '0');
export const plural = (n: number, one: string, many = `${one}s`): string => (Math.abs(n) === 1 ? one : many);
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

export function greeting(now: Date): string {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? `${parts[0]?.charAt(0) ?? ''}${parts.at(-1)?.charAt(0) ?? ''}` : (parts[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

/** "2026-12-28" as that day here, not midnight in London. */
export const parseDay = (iso: string): Date => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12);
};

/** A date as "2026-12-28", in the student's own time zone. */
export const isoDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** "28 Dec 2026, 14:05", in the reader's own style. */
export const when = (iso: string): string => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

/** "1 card", "1,200 cards" */
export const count = (n: number, one: string, many?: string): string => `${n.toLocaleString()} ${plural(n, one, many)}`;
