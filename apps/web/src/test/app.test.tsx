import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { SessionProvider } from '../lib/session';
import type { Dashboard, User } from '../lib/types';
import { ToastProvider } from '../ui/Toasts';

const ADA: User = { id: 'u1', name: 'Ada Okafor', email: 'ada@school.test', role: 'student', level: 'ss2' };
const DASH: Dashboard = {
  student: { name: 'Ada Okafor' },
  streak: { days: 0, deltaWeek: 0 },
  studyToday: { minutes: 0, deltaMinutes: 0 },
  practice: { exam: 'WAEC', average: null, quizzes: 2, quizzesNeeded: 5, topicsPractised: 1, topicsTotal: 12 },
  confidence: { percent: 60, delta: 0, deltaLabel: 'so far' },
  focus: [{ id: 'f1', topic: 'Sets', subject: 'Mathematics', minutes: 30, done: false }],
  subjects: [{ name: 'Mathematics', score: 80, tried: true }, { name: 'Biology', score: 70, tried: false }],
  weekly: Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-2${i}`, minutes: 0 })),
};
type Answer = [status: number, body?: unknown];

/** Opens the app at an address with a pretend API. Returns what was sent to it. */
function open(path: string, routes: Record<string, Answer>) {
  const sent: { key: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url.split('?')[0]}`;
    sent.push({ key, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const [status, body] = routes[key] ?? (key === 'GET /api/announcements' ? [200, { announcements: [] }] : [404, {}]);
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  });
  render(<MemoryRouter initialEntries={[path]}><SessionProvider><ToastProvider><App /></ToastProvider></SessionProvider></MemoryRouter>);
  return sent;
}
const OUT: Answer = [401, { error: { code: 'unauthorized', message: 'Sign in to continue.' } }];
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
afterEach(cleanup);

describe('signing in', () => {
  it('sends a visitor from a page to sign-in, and back to it afterwards', async () => {
    open('/dashboard', { 'GET /api/me': OUT, 'POST /api/auth/login': [200, { status: 'authenticated', user: ADA }], 'GET /api/dashboard/overview': [200, DASH] });
    await screen.findByRole('heading', { name: 'Welcome back' });
    type('Email', ADA.email);
    type('Password', 'whatever-123');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: /Ada$/ });
  });
  it('will not create an account without a class, then sends the class chosen', async () => {
    const sent = open('/signup', { 'GET /api/me': OUT, 'POST /api/auth/register': [201, { status: 'authenticated', user: ADA }], 'GET /api/dashboard/overview': [200, DASH] });
    await screen.findByRole('heading', { name: 'Create your account' });
    type('Full name', 'Ada Okafor');
    type('Email', ADA.email);
    type('Password', 'long-enough-1');
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Choose your class.')).toBeTruthy();
    expect(sent.some((s) => s.key.startsWith('POST'))).toBe(false);
    fireEvent.click(screen.getByLabelText('SS 2'));
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(sent.find((s) => s.key.startsWith('POST'))?.body).toEqual({ name: 'Ada Okafor', email: ADA.email, password: 'long-enough-1', level: 'ss2' }));
  });
  it('asks for the second step when the account has one, and shows a wrong code', async () => {
    const sent = open('/login', { 'GET /api/me': OUT, 'POST /api/auth/login': [200, { status: 'two_factor_required', challengeId: 'c1', expiresInSec: 300 }], 'POST /api/auth/2fa/verify': [401, { error: { code: 'invalid_code', message: 'That code is not right.' } }] });
    await screen.findByRole('heading', { name: 'Welcome back' });
    type('Email', ADA.email);
    type('Password', 'whatever-123');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Two-factor authentication' });
    fireEvent.paste(screen.getByLabelText('Digit 1'), { clipboardData: { getData: () => '123 456' } });
    await screen.findByText('That code is not right.');
    expect(sent.at(-1)?.body).toMatchObject({ challengeId: 'c1', code: '123456', kind: 'totp' });
  });
});

describe('the dashboard', () => {
  it('shows no exam score before there are enough quizzes, and does not rank untried subjects', async () => {
    open('/dashboard', { 'GET /api/me': [200, ADA], 'GET /api/dashboard/overview': [200, DASH] });
    await screen.findByText('WAEC practice');
    expect(screen.getByText('3 more quizzes to see your average')).toBeTruthy();
    expect(screen.getByText('Not tried yet')).toBeTruthy();
    expect(screen.queryByText('Weakest subject')).toBeNull();
    expect(document.body.textContent).not.toMatch(/your weakest subject/);
    expect(document.body.textContent).not.toMatch(/GPA/i);
  });
  it('puts a tick back when it could not be saved', async () => {
    open('/dashboard', { 'GET /api/me': [200, ADA], 'GET /api/dashboard/overview': [200, DASH], 'POST /api/dashboard/focus/f1': [500, {}] });
    const tick = await screen.findByRole('button', { name: /^Sets/ });
    fireEvent.click(tick);
    expect(tick.getAttribute('aria-pressed')).toBe('true');
    await screen.findByText("We couldn't save that. Try again.");
    expect(tick.getAttribute('aria-pressed')).toBe('false');
  });
  it('asks a student with no class to choose one first', async () => {
    open('/dashboard', { 'GET /api/me': [200, { ...ADA, level: null }] });
    await screen.findByRole('heading', { name: 'Which class are you in?' });
  });
  it('does not show student pages to a teacher', async () => {
    open('/quiz', { 'GET /api/me': [200, { ...ADA, role: 'teacher', level: null }] });
    await screen.findByRole('heading', { name: 'Your pages are being rebuilt' });
  });
});
