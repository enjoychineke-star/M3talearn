import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Dashboard } from '../lib/types';
import { ADA, open, type Answer } from './open';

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
  it('says the reset link is on its way only when email can be sent', async () => {
    for (const [sending, heading] of [[true, 'Check your inbox'], [false, 'Email is not set up yet']] as const) {
      open('/forgot', { 'GET /api/me': OUT, 'POST /api/auth/password/forgot': [202, { status: 'accepted', sending }] });
      await screen.findByRole('heading', { name: 'Reset your password' });
      type('Email', ADA.email);
      fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
      await screen.findByRole('heading', { name: heading });
      cleanup();
    }
  });
  it('creates an account without asking for a class', async () => {
    const sent = open('/signup', { 'GET /api/me': OUT, 'POST /api/auth/register': [201, { status: 'authenticated', user: ADA }], 'GET /api/dashboard/overview': [200, DASH] });
    await screen.findByRole('heading', { name: 'Create your account' });
    type('Full name', 'Ada Okafor');
    type('Email', ADA.email);
    type('Password', 'long-enough-1');
    expect(screen.queryByLabelText('SS 2')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(sent.find((s) => s.key.startsWith('POST'))?.body).toEqual({ name: 'Ada Okafor', email: ADA.email, password: 'long-enough-1' }));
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
  it('asks a student with no class for it on a form of its own, then lets them in', async () => {
    const sent = open('/dashboard', { 'GET /api/me': [200, { ...ADA, level: null }], 'PUT /api/me/level': [204], 'PUT /api/guidance/track': [200, {}], 'GET /api/dashboard/overview': [200, DASH] });
    await screen.findByRole('heading', { name: 'Welcome, Ada' });
    fireEvent.click(screen.getByRole('button', { name: 'Start learning' }));
    expect(screen.getByText('Choose your class.')).toBeTruthy();
    expect(screen.queryByLabelText('Science')).toBeNull();
    fireEvent.click(screen.getByLabelText('SS 2'));
    fireEvent.click(screen.getByLabelText('Science'));
    fireEvent.click(screen.getByRole('button', { name: 'Start learning' }));
    await screen.findByText('WAEC practice');
    expect(sent.find((s) => s.key === 'PUT /api/me/level')?.body).toEqual({ level: 'ss2' });
    expect(sent.find((s) => s.key === 'PUT /api/guidance/track')?.body).toEqual({ track: 'science' });
  });
  it('takes a teacher who opens a student page to their dashboard, and an admin to theirs', async () => {
    open('/quiz', { 'GET /api/me': [200, { ...ADA, role: 'teacher', level: null }], 'GET /api/teacher/classes': [200, { classes: [] }] });
    await screen.findByRole('heading', { name: 'You have no classes yet' });
    cleanup();
    open('/quiz', { 'GET /api/me': [200, { ...ADA, role: 'admin', level: null }], 'GET /api/admin/overview': [500, {}] });
    await screen.findByRole('heading', { name: 'Admin dashboard' });
  });
  it('keeps question answers away from students', async () => {
    const sent = open('/questions', { 'GET /api/me': [200, ADA] });
    await waitFor(() => expect(sent.some((s) => s.key === 'GET /api/dashboard/overview')).toBe(true));
    expect(sent.some((s) => s.key === 'GET /api/curriculum')).toBe(false);
  });
});
