import { render } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { App } from '../App';
import { SessionProvider } from '../lib/session';
import type { User } from '../lib/types';
import { ToastProvider } from '../ui/Toasts';

export const ADA: User = { id: 'u1', name: 'Ada Okafor', email: 'ada@school.test', role: 'student', level: 'ss2' };

export type Answer = [status: number, body?: unknown];

/** Opens the app at an address with a pretend API (text is sent as it is, anything else as JSON). Returns what was sent to it. */
export function open(path: string, routes: Record<string, Answer>) {
  const sent: { key: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url.split('?')[0]}`;
    sent.push({ key, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const [status, body] = routes[key] ?? (key === 'GET /api/announcements' ? [200, { announcements: [] }] : [404, {}]);
    return new Response(status === 204 ? null : typeof body === 'string' ? body : JSON.stringify(body), { status });
  });
  render(<StrictMode><MemoryRouter initialEntries={[path]}><SessionProvider><ToastProvider><App /></ToastProvider></SessionProvider></MemoryRouter></StrictMode>);
  return sent;
}
