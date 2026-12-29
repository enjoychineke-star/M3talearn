import { useSyncExternalStore } from 'react';
import { localStore } from './store';

/**
 * How the site looks for this person, on this device. The choice is kept in the browser and written as data-* on
 * <html>, where the style sheets pick it up. public/theme.js does the same before the first paint, so a light page never
 * flashes dark: change the key or the names in both places.
 */
export const LOOKS = {
  mode: ['dark', 'light', 'system'],
  accent: ['blue', 'violet', 'pink', 'green', 'orange', 'aqua'],
  scene: ['stars', 'shapes', 'waves', 'bubbles', 'off'],
  bubble: ['glass', 'solid', 'soft', 'comic'],
  wall: ['none', 'dots', 'maths', 'glow'],
  text: ['normal', 'large'],
} as const;
export type Look = { [K in keyof typeof LOOKS]: (typeof LOOKS)[K][number] };
export const DEFAULT_LOOK: Look = { mode: 'dark', accent: 'blue', scene: 'stars', bubble: 'glass', wall: 'none', text: 'normal' };

const KEY = 'm3ta.look';
const BAR = { dark: '#0B0F14', light: '#F1F4FA' };

/** Reads a saved look. Anything missing or unknown falls back to the original look. */
export function parseLook(raw: string | null): Look {
  let saved: Record<string, unknown> = {};
  try {
    const value: unknown = JSON.parse(raw ?? '{}');
    if (typeof value === 'object' && value !== null) saved = value as Record<string, unknown>;
  } catch {
    /* not ours */
  }
  const pick = <K extends keyof Look>(key: K): Look[K] => {
    const options: readonly unknown[] = LOOKS[key];
    return (options.includes(saved[key]) ? saved[key] : DEFAULT_LOOK[key]) as Look[K];
  };
  return { mode: pick('mode'), accent: pick('accent'), scene: pick('scene'), bubble: pick('bubble'), wall: pick('wall'), text: pick('text') };
}

let look = parseLook(localStore.get(KEY));
const listeners = new Set<() => void>();
const wantsLight = () => window.matchMedia('(prefers-color-scheme: light)');

function apply(): void {
  look = { ...look }; // a new object, so everything that reads it looks again
  const mode = look.mode === 'system' ? (wantsLight().matches ? 'light' : 'dark') : look.mode;
  Object.assign(document.documentElement.dataset, { ...look, mode });
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[mode]);
  for (const tell of listeners) tell();
}

export function setLook(change: Partial<Look>): void {
  look = { ...look, ...change };
  localStore.set(KEY, JSON.stringify(look));
  apply();
}

/** Follows the device between light and dark, and other tabs of this site. Called once, when the app starts. */
export function startLook(): void {
  apply();
  wantsLight().addEventListener('change', apply);
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY) return;
    look = parseLook(event.newValue);
    apply();
  });
}

export const useLook = (): Look =>
  useSyncExternalStore((tell) => {
    listeners.add(tell);
    return () => listeners.delete(tell);
  }, () => look);
