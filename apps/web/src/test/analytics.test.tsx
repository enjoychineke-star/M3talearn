import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Analytics } from '../lib/types';
import { streaks } from '../pages/Analytics';
import { ADA, open } from './open';

afterEach(cleanup);
const day = (offset: number) => new Date(Date.UTC(2025, 11, 29 + offset)).toISOString().slice(0, 10); // a Monday first
const EMPTY: Analytics = {
  heatmap: { days: Array.from({ length: 366 }, (_, i) => ({ date: day(i), minutes: 0 })) },
  weeks: Array.from({ length: 8 }, (_, i) => ({ weekStart: day(315 + i * 7), minutes: 0, avgScore: null, quizzes: 0, current: i === 7 })),
  months: Array.from({ length: 6 }, (_, i) => ({ month: `2026-${String(i + 7).padStart(2, '0')}`, minutes: 0, avgScore: null, current: i === 5 })),
  subjects: [{ name: 'Biology', score: 70, previous: null, minutes: 0, tried: false }, { name: 'Mathematics', score: 70, previous: null, minutes: 0, tried: false }],
  weakConcepts: [],
  growth: Array.from({ length: 12 }, (_, i) => ({ weekStart: day(287 + i * 7), confidence: null })),
  practice: { exam: 'WAEC', average: null, quizzes: 0, quizzesNeeded: 5, topicsPractised: 0, topicsTotal: 12 },
};
const DATA: Analytics = {
  ...EMPTY,
  heatmap: { days: EMPTY.heatmap.days.map((d, i) => ({ ...d, minutes: i === 364 ? 45 : i === 363 ? 20 : 0 })) },
  weeks: EMPTY.weeks.map((w, i) => ({ ...w, avgScore: i < 6 ? null : 40 + i })),
  subjects: [{ name: 'Biology', score: 70, previous: null, minutes: 0, tried: false }, { name: 'Mathematics', score: 47, previous: null, minutes: 12, tried: true }],
  weakConcepts: [
    { concept: 'Indices', subject: 'Mathematics', quizTopic: 'Indices', accuracy: 40, attempts: 5, trend: 'flat' },
    { concept: 'Matrices', subject: 'Mathematics', quizTopic: 'Matrices', accuracy: 100, attempts: 5, trend: 'up' },
  ],
  growth: EMPTY.growth.map((g, i) => ({ ...g, confidence: i < 10 ? null : 50 + i })),
  practice: { ...EMPTY.practice, quizzes: 2, topicsPractised: 2 },
};
const show = (data: Analytics) => open('/analytics', { 'GET /api/me': [200, ADA], 'GET /api/analytics': [200, data] });

describe('analytics', () => {
  it('shows a new student what to do, not a page of zeros', async () => {
    show(EMPTY);
    expect((await screen.findByRole('link', { name: 'Take your first quiz' })).getAttribute('href')).toBe('/quiz');
    expect(document.body.textContent).not.toMatch(/70%|60%/);
  });
  it('shows only real results, and never an assumed score', async () => {
    show(DATA);
    await screen.findByRole('heading', { name: 'Study activity' });
    expect(document.body.textContent).not.toMatch(/70%|GPA/);
    expect(screen.getByText(/Not tried yet: Biology/)).toBeTruthy();
    expect(screen.getByText('3 more quizzes to see it')).toBeTruthy();
    expect(screen.getByText(/Current streak 2 days/)).toBeTruthy();
    const weak = within(screen.getByRole('region', { name: 'Topics to work on' }));
    expect(weak.getByText('Indices')).toBeTruthy();
    expect(weak.queryByText('Matrices')).toBeNull();
  });
  it('reads the charts out with the keyboard', async () => {
    show(DATA);
    const chart = await screen.findByRole('group', { name: /Confidence went from 60% to 61% over 2 weeks/ });
    fireEvent.focus(chart);
    expect(chart.querySelector('.tip')?.textContent).toMatch(/61%$/);
    fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(chart.querySelector('.tip')?.textContent).toMatch(/60%$/);
    const today = screen.getByRole('grid').querySelector<HTMLElement>('[tabindex="0"]');
    today?.focus();
    fireEvent.keyDown(today as HTMLElement, { key: 'ArrowLeft' });
    expect(document.activeElement?.getAttribute('data-index')).toBe('358');
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/no study$/);
    // A clicked day becomes the place the arrows move from.
    act(() => document.querySelector<HTMLElement>('[data-index="100"]')?.focus());
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowLeft' });
    expect(document.activeElement?.getAttribute('data-index')).toBe('93');
  });
  it('keeps a streak alive until the day is over', () => {
    const d = (...m: number[]) => m.map((minutes, i) => ({ date: day(i), minutes }));
    expect(streaks(d(5, 5, 5, 0, 5, 5, 0))).toEqual({ current: 2, longest: 3 });
    expect(streaks(d(5, 5, 0, 0))).toEqual({ current: 0, longest: 2 });
  });
});
