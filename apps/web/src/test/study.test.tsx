import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { calendarFile } from '../lib/calendar-file';
import type { Card, Deck, Note, Plan, PlanSession } from '../lib/types';
import { ADA, open, type Answer } from './open';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
});
const ME: Record<string, Answer> = { 'GET /api/me': [200, ADA] };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

const SESSION: PlanSession = {
  id: 's1', start: '08:00', end: '09:00', topicId: 'chain-rule', topic: 'Chain Rule', subject: 'Mathematics', priority: 'high', done: false,
  tasks: [{ kind: 'questions', count: 10, minutes: 30 }, { kind: 'revision', minutes: 30 }],
};
const PLAN: Plan = {
  id: 'p1', weekStart: '2026-12-28', summary: '1 session of 60 minutes, starting at 08:00.', reasons: ['Because.'], constraints: { days: [2], startTime: '08:00', sessionMinutes: 60 },
  days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((label, i) => ({ label, date: i < 4 ? `2026-12-${28 + i}` : `2027-01-0${i - 3}`, sessions: i === 1 ? [SESSION] : [] })),
};

describe('the study plan', () => {
  it('starts empty, insists on a study day, then sends the choices and shows the week', async () => {
    const sent = open('/plan', { ...ME, 'POST /api/planner/generate': [200, PLAN] });
    await screen.findByText('No plan for this week yet');
    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']) press(day);
    press('Make my plan');
    expect(screen.getByRole('alert').textContent).toBe('Choose at least one study day.');
    press('Tuesday');
    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '08:00' } });
    press('Make my plan');
    await screen.findByRole('heading', { name: 'Chain Rule' });
    expect(sent.find((s) => s.key.endsWith('/generate'))?.body).toEqual({ constraints: { days: [2], startTime: '08:00', sessionMinutes: 60 }, variation: 0 });
    expect(screen.getByRole('link', { name: 'Practise Chain Rule with a quiz' }).getAttribute('href')).toBe('/quiz?topic=chain-rule');
    await waitFor(() => expect(document.activeElement?.id).toBe('week-title'));
  });
  it('ticks a session, and puts it back when that could not be saved', async () => {
    open('/plan', { ...ME, 'GET /api/planner/current': [200, PLAN], 'POST /api/planner/sessions/s1': [500, {}] });
    await screen.findByText('0 of 1 done');
    press('Done: Chain Rule, 8:00');
    expect(screen.getByText('1 of 1 done')).toBeTruthy();
    await screen.findByText("We couldn't save that. Try again.");
    expect(screen.getByText('0 of 1 done')).toBeTruthy();
  });
  it('writes a calendar file other apps can read', () => {
    const topic = 'Acids, bases; and salts in everyday life, with a very long name that needs folding ₦';
    const plan = { ...PLAN, days: PLAN.days.map((d) => ({ ...d, sessions: d.sessions.map((s) => ({ ...s, topic })) })) };
    const file = calendarFile(plan, new Date('2026-12-28T10:00:00Z'));
    expect(file).toContain('DTSTART:20261229T080000\r\nDTEND:20261229T090000\r\n');
    expect(file).toContain('DTSTAMP:20261228T100000Z');
    expect(file.replace(/\r\n /g, '')).toContain('SUMMARY:Study: Acids\\, bases\\; and salts');
    expect(file.split('\r\n').every((line) => new TextEncoder().encode(line).length <= 75)).toBe(true);
    expect(file.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
});

const NOTE: Note = { id: 'n1', title: 'Photosynthesis', body: 'Chlorophyll is the green pigment that absorbs sunlight. '.repeat(3).trim(), updatedAt: '2026-12-28T10:00:00.000Z' };
const LIST = { notes: [{ id: 'n1', title: NOTE.title, preview: 'Chlorophyll', chars: NOTE.body.length, updatedAt: NOTE.updatedAt }], limit: 200 };

describe('notes', () => {
  it('checks a new note before sending it, saves it, and offers flashcards', async () => {
    const sent = open('/notes', { ...ME, 'GET /api/notes': [200, { notes: [], limit: 200 }], 'POST /api/notes': [201, NOTE] });
    await screen.findByText(/No notes yet/);
    press('Save note');
    expect(screen.getByRole('alert').textContent).toBe('Give your note a title.');
    type('Title', NOTE.title);
    type('Note', NOTE.body);
    press('Save note');
    await screen.findByText('Saved.');
    expect(sent.find((s) => s.key === 'POST /api/notes')?.body).toEqual({ title: NOTE.title, body: NOTE.body });
    expect(screen.getByText('1 of 200 notes')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Make flashcards' }).getAttribute('href')).toBe('/flashcards?note=n1');
  });
  it('keeps unsaved writing when the student looks at another page', async () => {
    const routes: Record<string, Answer> = { ...ME, 'GET /api/notes': [200, LIST], 'GET /api/notes/n1': [200, NOTE], 'GET /api/flashcards/decks': [200, { decks: [], limit: 100 }] };
    open('/notes?id=n1', routes);
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>('Title').value).toBe(NOTE.title));
    type('Title', 'Photosynthesis, part 2');
    fireEvent.click(screen.getByRole('link', { name: 'Flashcards' }));
    await screen.findByText('Your decks');
    fireEvent.click(screen.getByRole('link', { name: 'Notes' }));
    await screen.findByText('Your unsaved changes are back.');
    expect(screen.getByLabelText<HTMLInputElement>('Title').value).toBe('Photosynthesis, part 2');
  });
  it('deletes only on the second press', async () => {
    const sent = open('/notes?id=n1', { ...ME, 'GET /api/notes': [200, LIST], 'GET /api/notes/n1': [200, NOTE], 'DELETE /api/notes/n1': [200, { ok: true }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(sent.some((s) => s.key.startsWith('DELETE'))).toBe(false);
    press('Press again to delete');
    await screen.findByText(/Note deleted/);
    expect(screen.getByLabelText<HTMLInputElement>('Title').value).toBe('');
  });
});

const DECK: Deck = { id: 'd1', title: 'Photosynthesis', noteId: 'n1', noteTitle: 'Photosynthesis', total: 2, due: 0, fresh: 2 };
const CARD: Card = { id: 'c1', front: 'What is chlorophyll?', back: 'The green pigment.', quote: 'Chlorophyll is the green pigment that absorbs sunlight.', origin: 'basic', dueAt: null };

describe('flashcards', () => {
  it('makes cards from the note that was linked, and says how they were made', async () => {
    const sent = open('/flashcards?note=n1', {
      ...ME, 'GET /api/notes': [200, LIST], 'GET /api/flashcards/decks': [200, { decks: [], limit: 100 }],
      'POST /api/flashcards/generate': [200, { deck: DECK, created: [CARD], dropped: 0, duplicates: 0, mode: 'basic' }], 'GET /api/flashcards/decks/d1': [200, { deck: DECK, cards: [CARD] }],
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Make flashcards' }));
    await screen.findByText("Made 1 card from your note. The questions come straight from your note's own sentences.");
    expect(sent.find((s) => s.key.endsWith('/generate'))?.body).toEqual({ noteId: 'n1', count: 10, focus: '' });
    expect(screen.getByText('Made from your sentences')).toBeTruthy();
  });
  it('studies a card: answer hidden first, then rated once', async () => {
    const { id, front, back, quote } = CARD;
    const sent = open('/flashcards/d1/study', { ...ME, 'GET /api/flashcards/decks/d1/study': [200, { cards: [{ id, front, back, quote, state: 'new' }], remaining: { due: 0, fresh: 1 } }], 'POST /api/flashcards/cards/c1/review': [200, CARD] });
    await screen.findByText(front);
    expect(screen.queryByText(back)).toBeNull();
    fireEvent.keyDown(document.body, { key: '3' });
    expect(sent.some((s) => s.key.startsWith('POST'))).toBe(false);
    fireEvent.keyDown(document.body, { key: ' ' });
    expect(screen.getByText(back)).toBeTruthy();
    fireEvent.keyDown(document.body, { key: '3' });
    await screen.findByRole('heading', { name: 'Session finished' });
    expect(sent.filter((s) => s.key.startsWith('POST')).map((s) => s.body)).toEqual([{ rating: 'good' }]);
    expect(screen.getByText('You answered 1 card.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull();
  });
  it('says so when a deck is gone', async () => {
    open('/flashcards/nope', ME);
    await screen.findByText('That deck no longer exists.');
  });
});

describe('the tutor, opened from another page', () => {
  it('asks once and shows the answer', async () => {
    const lines = [{ type: 'start', approach: { kind: 'standard', label: 'Explanation' } }, { type: 'block', block: { type: 'text', text: 'Start from the inside.' } }, { type: 'done' }];
    const sent = open('/tutor?topic=Chain%20Rule', { ...ME, 'POST /api/tutor/messages': [200, lines.map((l) => JSON.stringify(l)).join('\n')] });
    await screen.findByText('Start from the inside.');
    expect(sent.filter((s) => s.key.startsWith('POST'))).toHaveLength(1);
  });
});
