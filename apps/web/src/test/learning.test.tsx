import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOOK, parseLook, setLook } from '../lib/look';
import type { ExamReview, Guidance, Paper } from '../lib/types';
import { ADA, open } from './open';

afterEach(cleanup);

const topic = (id: string, name: string, subject: string, level: string, questions = 14, fresh = questions) => ({ id, name, subject, level, questions, fresh, subjectScore: 50, tried: fresh < questions });
const TOPICS = { confidence: { percent: 55, delta: 0 }, topics: [topic('m1', 'Sets', 'Mathematics', 'ss2'), topic('m2', 'Surds', 'Mathematics', 'ss1'), topic('b1', 'Osmosis', 'Biology', 'ss2', 12)] };
const Q = { id: 'q7', number: 7, difficulty: 2, prompt: 'What is 3 + 4?', options: [{ id: 'a', text: '7' }, { id: 'b', text: '8' }] };
const quizPage = (extra = {}) => ({ 'GET /api/me': [200, ADA] as [number, unknown], 'GET /api/quizzes/topics': [200, TOPICS] as [number, unknown], 'GET /api/assignments': [200, { assignments: [] }] as [number, unknown], 'GET /api/quizzes/current': [200, { quiz: null }] as [number, unknown], ...extra });

describe('choosing a quiz', () => {
  it('starts a long quiz over a whole subject', async () => {
    const sent = open('/quiz', quizPage({ 'POST /api/quizzes': [200, { quizId: 'z', total: 26, question: { ...Q, number: 1 } }] }));
    fireEvent.click(await screen.findByLabelText('60'));
    fireEvent.click(screen.getByLabelText(/every class so far/));
    fireEvent.click(screen.getByRole('button', { name: 'Start 28-question quiz' }));
    await screen.findByText('What is 3 + 4?');
    expect(sent.find((s) => s.key === 'POST /api/quizzes')?.body).toEqual({ subject: 'Mathematics', scope: 'stage', length: 60 });
  });
  it('finds one topic in another subject', async () => {
    const sent = open('/quiz', quizPage({ 'POST /api/quizzes': [200, { quizId: 'z', total: 5, question: { ...Q, number: 1 } }] }));
    fireEvent.click(await screen.findByLabelText('Biology'));
    fireEvent.change(screen.getByLabelText('Find a topic in Biology'), { target: { value: 'osm' } });
    fireEvent.click(screen.getByLabelText(/^Osmosis/));
    fireEvent.click(screen.getByLabelText('5'));
    fireEvent.click(screen.getByRole('button', { name: 'Start 5-question quiz' }));
    await waitFor(() => expect(sent.find((s) => s.key === 'POST /api/quizzes')?.body).toEqual({ topicId: 'b1', length: 5 }));
  });
  it('carries on a quiz left open, and can finish it early', async () => {
    const result = { correct: 4, total: 6, topic: 'Mathematics', byTopic: [{ id: 'm1', name: 'Sets', correct: 1, total: 3 }, { id: 'm2', name: 'Surds', correct: 3, total: 3 }], review: [{ prompt: 'Same words', difficulty: 1, correct: true, yourAnswer: '1', correctAnswer: '1', explanation: 'x' }, { prompt: 'Same words', difficulty: 1, correct: false, yourAnswer: '2', correctAnswer: '3', explanation: 'y' }], evaluation: { confidence: { before: 50, after: 52 }, subject: { name: 'Mathematics', before: null, after: 60 }, reasons: [] } };
    open('/quiz', quizPage({ 'GET /api/quizzes/current': [200, { quiz: { quizId: 'z', topic: 'Mathematics', total: 20, answered: 6, question: Q } }], 'POST /api/quizzes/z/finish': [200, { result }] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue quiz' }));
    await screen.findByText('What is 3 + 4?');
    fireEvent.click(screen.getByRole('button', { name: 'Finish now' }));
    await screen.findByRole('heading', { name: 'How each topic went' });
    expect(screen.getAllByText('Same words')).toHaveLength(2);
  });
});

describe('confirming an email address', () => {
  const NEW = { ...ADA, emailVerified: false, emailRequired: true };
  it('holds everything back until the code is right when the server needs it', async () => {
    const sent = open('/dashboard', { 'GET /api/me': [200, NEW], 'POST /api/auth/email/verify': [422, { error: { code: 'invalid_code', message: 'That code is not right.' } }] });
    const first = await screen.findByLabelText('Digit 1');
    expect(screen.queryByRole('button', { name: 'Do this later' })).toBeNull();
    fireEvent.paste(first, { clipboardData: { getData: () => '123 456' } });
    await screen.findByText('That code is not right.');
    expect(sent.find((s) => s.key === 'POST /api/auth/email/verify')?.body).toEqual({ code: '123456' });
    expect(sent.some((s) => s.key === 'GET /api/dashboard/overview')).toBe(false);
  });
  it('goes on to the class form once the code is right', async () => {
    open('/dashboard', { 'GET /api/me': [200, { ...NEW, level: null }], 'POST /api/auth/email/verify': [204] });
    fireEvent.paste(await screen.findByLabelText('Digit 1'), { clipboardData: { getData: () => '123456' } });
    await screen.findByRole('heading', { name: 'Welcome, Ada' });
  });
});

describe('JAMB practice', () => {
  const SS3 = { ...ADA, level: 'ss3' };
  const HOME = { open: true, papers: { full: { english: 60, other: 40, minutes: 120 }, short: { english: 15, other: 15, minutes: 40 } }, subjects: ['Physics', 'Chemistry', 'Biology', 'Economics'], waec: { questions: 50, minutes: 60, subjects: ['Physics'] }, path: { open: false, questions: 36, minutes: 40 }, current: null, history: [] };
  const paper: Paper = { id: 'e1', kind: 'short', secondsLeft: 2400, sections: [{ subject: 'Use of English', from: 0, count: 1 }, { subject: 'Physics', from: 1, count: 1 }], questions: [{ number: 1, prompt: 'Pick the noun', options: ['run', 'dog', 'red', 'fast'], chosen: null }, { number: 2, prompt: 'Unit of force', options: ['newton', 'joule', 'watt', 'volt'], chosen: null }] };
  const review: ExamReview = { id: 'e1', kind: 'short', finishedAt: '2026-12-29T10:00:00Z', result: { total: 200, outOf: 400, correct: 1, answered: 1, questions: 2, minutes: 1, subjects: [{ subject: 'Use of English', score: 100, correct: 1, count: 1 }], revise: [{ topic: 'Forces', subject: 'Physics', wrong: 1, count: 1 }] }, sections: paper.sections, questions: [{ ...paper.questions[1]!, topic: 'Forces', correct: 0, explanation: 'Force is in newtons.' }] };
  it('needs three subjects, keeps each answer, and warns about blanks before marking', async () => {
    const sent = open('/jamb', { 'GET /api/me': [200, SS3], 'GET /api/exams': [200, HOME], 'POST /api/exams': [200, { paper }], 'PUT /api/exams/e1/answers': [204], 'POST /api/exams/e1/finish': [200, review], 'GET /api/exams/e1': [200, review] });
    const start = await screen.findByRole<HTMLButtonElement>('button', { name: 'Start the paper' });
    expect(start.disabled).toBe(true);
    for (const name of ['Physics', 'Chemistry', 'Biology']) fireEvent.click(screen.getByLabelText(name));
    expect(screen.getByLabelText<HTMLInputElement>('Economics').disabled).toBe(true);
    fireEvent.click(start);
    fireEvent.click(await screen.findByLabelText(/dog/));
    fireEvent.click(screen.getByRole('button', { name: 'Finish the paper' }));
    expect(screen.getByText(/1 question is still blank/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Finish and mark' }));
    await screen.findByRole('heading', { name: 'You scored 200 of 400' });
    expect(sent.find((s) => s.key === 'PUT /api/exams/e1/answers')?.body).toEqual({ number: 1, option: 1 });
    expect(screen.getByText('Force is in newtons.')).toBeTruthy();
  });
  it('is in the menu for SS 3 only', async () => {
    open('/settings', { 'GET /api/me': [200, SS3] });
    expect(await screen.findByRole('link', { name: 'JAMB practice' })).toBeTruthy();
    cleanup();
    open('/settings', { 'GET /api/me': [200, ADA] });
    await screen.findByRole('link', { name: 'My path' });
    expect(screen.queryByRole('link', { name: 'JAMB practice' })).toBeNull();
  });
});

describe('my path', () => {
  const view: Guidance = { stage: 'junior', interests: [{ id: 'build', text: 'Fixing things', answer: 2 }, { id: 'write', text: 'Writing stories', answer: null }], track: null, chosen: [], quizzed: 0, streams: [{ id: 'science', name: 'Science', about: 'Physics and more.', careers: ['Engineer'], fit: 80, because: ['You enjoy fixing things'], subjects: ['Physics'] }], courses: [], finder: null };
  it('keeps earlier answers when another is given', async () => {
    const sent = open('/path', { 'GET /api/me': [200, { ...ADA, level: 'jss3' }], 'GET /api/guidance': [200, view], 'PUT /api/guidance/interests': [200, view], 'PUT /api/guidance/track': [200, { ...view, track: 'science' }] });
    const row = await screen.findByRole('group', { name: 'Writing stories' });
    fireEvent.click(within(row).getByLabelText('A little'));
    await waitFor(() => expect(sent.find((s) => s.key === 'PUT /api/guidance/interests')?.body).toEqual({ interests: { build: 2, write: 1 } }));
    fireEvent.click(await screen.findByRole('button', { name: 'Choose Science' }));
    await screen.findByRole('button', { name: 'Chosen. Undo' });
  });
  it('lets JSS 1 look but not choose', async () => {
    open('/path', { 'GET /api/me': [200, { ...ADA, level: 'jss1' }], 'GET /api/guidance': [200, view] });
    await screen.findByText('80% match');
    expect(screen.queryByRole('button', { name: 'Choose Science' })).toBeNull();
  });
});

const SYLLABUS = { subjects: [{ id: 'biology', name: 'Biology', levels: [{ level: 'ss2', name: 'SS 2', topics: [{ id: 'bio.o', name: 'Osmosis' }, { id: 'bio.e', name: 'Excretion' }] }] }] };

describe('the tutor page', () => {
  it('lets a student read a question from a link before it is sent', async () => {
    const sent = open('/tutor?ask=How%20do%20I%20choose%3F', { 'GET /api/me': [200, ADA], 'GET /api/tutor': [200, { photos: false, ai: false }], 'GET /api/curriculum': [200, SYLLABUS] });
    await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>('Message your AI tutor').value).toBe('How do I choose?'));
    expect(await screen.findByText('From the syllabus notes')).toBeTruthy();
    expect(screen.getByText('Browse all 2 topics in 1 subjects')).toBeTruthy();
    expect(sent.some((s) => s.key.startsWith('POST'))).toBe(false);
  });
});

describe('flashcards from the syllabus', () => {
  const deck = { id: 'd1', title: 'Osmosis', noteId: null, noteTitle: null, topicId: 'bio.o', topicOf: 'Biology, SS 2', fromMistakes: false, total: 2, due: 0, fresh: 2, createdAt: '2026-12-29T00:00:00Z' };
  const card = (id: string, front: string, back: string) => ({ id, front, back, quote: null, origin: 'topic', dueAt: null });
  const cards = [card('c1', 'What is osmosis?', 'Water moving'), card('c2', 'Through what?', 'A membrane')];
  const base = { 'GET /api/me': [200, ADA] as [number, unknown], 'GET /api/flashcards/decks/d1': [200, { deck, cards }] as [number, unknown] };
  it('makes a suggested deck in one tap', async () => {
    const sent = open('/flashcards', { ...base, 'GET /api/flashcards/decks': [200, { decks: [], limit: 50 }], 'GET /api/notes': [200, { notes: [], limit: 50 }], 'GET /api/curriculum': [200, SYLLABUS], 'GET /api/flashcards/suggestions': [200, { ai: false, suggestions: [{ kind: 'topic', topicId: 'bio.o', title: 'Osmosis', subject: 'Biology', why: 'You missed 3 of 5' }] }], 'POST /api/flashcards/generate': [200, { deck, created: cards, dropped: 0, duplicates: 0, mode: 'basic' }] });
    fireEvent.click(await screen.findByRole('button', { name: /You missed 3 of 5/ }));
    await screen.findByText(/Made 2 cards from this topic\./);
    expect(sent.find((s) => s.key === 'POST /api/flashcards/generate')?.body).toEqual({ topicId: 'bio.o', count: 10 });
  });
  it('flips through every card and offers the missed ones again', async () => {
    open('/flashcards/d1/browse', base);
    fireEvent.click(await screen.findByRole('button', { name: 'Show the answer' }));
    expect(screen.getByRole('button', { name: 'Show the question' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    fireEvent.click(screen.getByRole('button', { name: 'Missed it' }));
    expect(screen.getByText('Got it: 1. Missed: 1.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Go over the 1 you missed' }));
    expect(screen.getByText('1 of 1')).toBeTruthy();
  });
});

describe('look and feel', () => {
  beforeEach(() => setLook(DEFAULT_LOOK));
  it('changes the page at once, remembers it, and can go back', async () => {
    open('/settings', { 'GET /api/me': [200, ADA] });
    fireEvent.click(await screen.findByLabelText('Light'));
    fireEvent.click(screen.getByLabelText('Pink'));
    expect(document.documentElement.dataset).toMatchObject({ mode: 'light', accent: 'pink' });
    expect(parseLook(localStorage.getItem('m3ta.look'))).toMatchObject({ mode: 'light', accent: 'pink', scene: 'stars' });
    fireEvent.click(await screen.findByRole('button', { name: 'Go back to the original look' }));
    expect(document.documentElement.dataset).toMatchObject({ mode: 'dark', accent: 'blue' });
  });
  it('falls back to the original for anything it does not know', () => {
    expect(parseLook('{"mode":"neon","accent":"pink"}')).toEqual({ ...DEFAULT_LOOK, accent: 'pink' });
    expect(parseLook('not json')).toEqual(DEFAULT_LOOK);
    expect(parseLook('null')).toEqual(DEFAULT_LOOK);
  });
});
