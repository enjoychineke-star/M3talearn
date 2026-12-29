import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ClassDetail, ClassStudent, Draft, TopicCoverage } from '../lib/types';
import { dueText, endOfDay } from '../ui/Assignments';
import { sortStudents } from '../pages/Teacher';
import { ADA, open } from './open';

afterEach(cleanup);

const TEACHER = { ...ADA, id: 't1', name: 'Mr Bello', role: 'teacher', level: null };
const row = (id: string, name: string, over: Partial<ClassStudent> = {}): ClassStudent => ({ id, name, average: 70, weakestTopic: 'Sets', trend: 'flat', lastActiveDays: 1, status: 'on_track', reason: null, ...over });
const STUDENTS = [
  row('s1', 'Zainab', { average: 90 }),
  row('s2', 'Chidi', { average: 41, status: 'attention', reason: 'Average below 55%' }),
  row('s3', 'Bola', { average: null, weakestTopic: null, lastActiveDays: null, status: 'new' }),
];
const CLASS: ClassDetail = {
  id: 'c1', name: 'SS 2 Gold', subject: 'Mathematics', code: 'K7MQ-4XPT', createdAt: '2026-12-01T00:00:00Z',
  summary: { studentCount: 3, minForStats: 3, classAverage: 66, weakTopic: { name: 'Sets', average: 40, belowCount: 2 }, strongTopic: { name: 'Algebra', average: 88, belowCount: 0 } },
  topics: [{ name: 'Sets', average: 40, belowCount: 2, attempted: 3 }, { name: 'Algebra', average: 88, belowCount: 0, attempted: 3 }],
  students: STUDENTS,
};
const ROUTES = {
  'GET /api/me': [200, TEACHER],
  'GET /api/teacher/classes': [200, { classes: [{ id: 'c1', name: 'SS 2 Gold', subject: 'Mathematics', studentCount: 3 }] }],
  'GET /api/teacher/classes/c1': [200, CLASS],
  'GET /api/teacher/classes/c1/assignments': [200, { assignments: [] }],
  'DELETE /api/teacher/classes/c1/students/s2': [200, { ok: true }],
  'POST /api/teacher/classes': [200, { id: 'c1', name: 'x', subject: 'Mathematics', code: 'K7MQ-4XPT' }],
  'GET /api/curriculum': [200, { levels: [{ id: 'ss2', name: 'SS 2' }], subjects: [{ id: 'mathematics', name: 'Mathematics' }] }],
} satisfies Record<string, [number, unknown]>;

describe('the teacher dashboard', () => {
  it('shows the class results, and puts students who need attention first', async () => {
    open('/dashboard', ROUTES);
    await screen.findByRole('heading', { name: 'SS 2 Gold' });
    expect(screen.getByText('66%')).toBeTruthy();
    expect(screen.getByText('from 2 students with a score')).toBeTruthy();
    const names = () => within(screen.getByRole('table')).getAllByRole('rowheader').map((h) => h.textContent);
    expect(names()).toEqual(['Chidi', 'Bola', 'Zainab']);
    fireEvent.click(screen.getByRole('button', { name: 'Student' }));
    expect(names()).toEqual(['Bola', 'Chidi', 'Zainab']);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Needs attention only (1)' }));
    expect(names()).toEqual(['Chidi']);
  });
  it('keeps students without a score last in both directions', () => {
    expect(sortStudents(STUDENTS, 'average', 1).map((s) => s.name)).toEqual(['Chidi', 'Zainab', 'Bola']);
    expect(sortStudents(STUDENTS, 'average', -1).map((s) => s.name)).toEqual(['Zainab', 'Chidi', 'Bola']);
  });
  it('removes a student only on the second press', async () => {
    const sent = open('/dashboard', ROUTES);
    const chidi = (await screen.findByRole('rowheader', { name: 'Chidi' })).closest('tr') as HTMLElement;
    const removed = () => sent.filter((s) => s.key.startsWith('DELETE')).length;
    fireEvent.click(within(chidi).getByRole('button'));
    expect(removed()).toBe(0);
    fireEvent.click(within(chidi).getByRole('button', { name: /Press again to remove/ }));
    await waitFor(() => expect(removed()).toBe(1));
  });
  it('checks a new class before sending it', async () => {
    const sent = open('/dashboard', { ...ROUTES });
    fireEvent.click(await screen.findByRole('button', { name: 'New class' }));
    fireEvent.change(screen.getByLabelText('Class name'), { target: { value: 'SS 2 Gold' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create class' }));
    expect(screen.getByText('Choose a subject.')).toBeTruthy();
    await screen.findByRole('option', { name: 'Mathematics' });
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Mathematics' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create class' }));
    await waitFor(() => expect(sent.find((s) => s.key === 'POST /api/teacher/classes')?.body).toEqual({ name: 'SS 2 Gold', subject: 'Mathematics' }));
  });
});

describe('assignments', () => {
  const A = { id: 'a1', topic: 'Sets', subject: 'Mathematics', note: 'Before the test', dueAt: '2099-01-01T22:59:59.000Z', open: true, done: 1, students: 3 };
  const MINE = { id: 'a1', className: 'SS 2 Gold', teacherName: 'Mr Bello', topic: 'Sets', subject: 'Mathematics', note: 'Before the test', dueAt: A.dueAt, ready: true, status: 'todo', score: null, doneAt: null };
  const TOPICS = { topics: [{ id: 'mathematics.ss2.sets', name: 'Sets', subject: 'Mathematics', level: 'SS 2' }] };
  it('lets a teacher set a quiz, due at the end of the chosen day', async () => {
    const sent = open('/dashboard', { ...ROUTES, 'GET /api/teacher/classes/c1/topics': [200, TOPICS], 'POST /api/teacher/classes/c1/assignments': [200, { id: 'a1' }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Set a quiz' }));
    await screen.findByRole('option', { name: 'Sets' });
    const set = () => fireEvent.click(screen.getByRole('button', { name: 'Set quiz' }));
    const posted = () => sent.find((s) => s.key === 'POST /api/teacher/classes/c1/assignments')?.body as { topicId: string; dueAt: string; note: string } | undefined;
    set();
    expect(screen.getByText('Choose a topic.')).toBeTruthy();
    expect(posted()).toBeUndefined();
    fireEvent.change(screen.getByLabelText('Topic'), { target: { value: 'mathematics.ss2.sets' } });
    fireEvent.change(screen.getByLabelText('Due by the end of'), { target: { value: '2027-01-08' } });
    set();
    await waitFor(() => expect(posted()).toBeTruthy());
    expect(posted()).toEqual({ topicId: 'mathematics.ss2.sets', dueAt: new Date(2027, 0, 8, 23, 59, 59).toISOString(), note: '' });
  });
  it('shows a teacher who has done it', async () => {
    open('/dashboard', { ...ROUTES, 'GET /api/teacher/classes/c1/assignments': [200, { assignments: [A] }], 'GET /api/teacher/assignments/a1': [200, { id: 'a1', students: [{ id: 's2', name: 'Chidi Eze', status: 'todo', score: null, doneAt: null }, { id: 's1', name: 'Zainab Musa', status: 'late', score: { correct: 4, total: 5 }, doneAt: A.dueAt }] }] });
    await screen.findByText(/1 of 3 done/);
    fireEvent.click(screen.getByRole('button', { name: 'See students for Sets' }));
    expect((await screen.findByText('Zainab Musa')).closest('li')?.textContent).toBe('Zainab MusaDone late · 4 of 5');
  });
  it('starts the set quiz itself, not the topic of the student\'s own level', async () => {
    const question = { id: 'q1', number: 1, difficulty: 2, prompt: 'What is 2 + 2?', options: [{ id: 'a', text: '4' }, { id: 'b', text: '5' }] };
    const sent = open('/quiz', { 'GET /api/me': [200, ADA], 'GET /api/quizzes/topics': [200, { confidence: { percent: 60, delta: 0 }, topics: [] }], 'GET /api/assignments': [200, { assignments: [MINE] }], 'POST /api/assignments/a1/start': [200, { quizId: 'z1', total: 5, question }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Start the Sets quiz' }));
    await screen.findByText('What is 2 + 2?');
    expect(sent.some((s) => s.key === 'POST /api/quizzes')).toBe(false);
  });
  it('still offers ordinary quizzes when the assignments cannot be read', async () => {
    open('/quiz', { 'GET /api/me': [200, ADA], 'GET /api/quizzes/topics': [200, { confidence: { percent: 60, delta: 0 }, topics: [{ id: 't', name: 'Algebra', subject: 'Mathematics', subjectScore: 60, tried: false, level: 'ss2', questions: 14, fresh: 14 }] }], 'GET /api/assignments': [500, {}] });
    await screen.findByText('Algebra');
    expect(screen.getAllByText(/couldn't load the quizzes your teacher set/).length).toBeGreaterThan(0);
  });
  it('writes due dates the way people say them', () => {
    const now = new Date(2026, 11, 31, 10);
    expect(dueText(endOfDay('2026-12-31'), now)).toBe('Due today');
    expect(dueText(endOfDay('2027-01-01'), now)).toBe('Due tomorrow');
    expect(dueText(endOfDay('2026-12-30'), now)).toMatch(/^Was due /);
    expect(dueText(endOfDay('2027-01-08'), now)).toMatch(/^Due .*8/);
  });
});

describe('my classes', () => {
  const PREVIEW = { name: 'SS 2 Gold', subject: 'Mathematics', teacherName: 'Mr Bello', studentCount: 3 };
  it('fills the box from an invite link, says what is shared, and joins only when asked', async () => {
    const sent = open('/classes?code=k7mq4xpt', {
      'GET /api/me': [200, ADA], 'GET /api/classes': [200, { classes: [] }], 'POST /api/classes/preview': [200, PREVIEW],
      'POST /api/classes/join': [200, { id: 'c1', ...PREVIEW, joinedAt: '2026-12-29T00:00:00Z' }],
    });
    const box = await screen.findByLabelText<HTMLInputElement>('Class code');
    expect(box.value).toBe('K7MQ-4XPT');
    fireEvent.click(screen.getByRole('button', { name: 'Find class' }));
    await screen.findByText('Your Mathematics quiz scores');
    expect(sent.some((s) => s.key === 'POST /api/classes/join')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Join class' }));
    await waitFor(() => expect(sent.find((s) => s.key === 'POST /api/classes/join')?.body).toEqual({ code: 'K7MQ4XPT' }));
  });
  it('keeps the code from an invite link through creating an account link and signing in', async () => {
    open('/classes?code=K7MQ-4XPT', {
      'GET /api/me': [401, { error: { code: 'unauthorized', message: 'Sign in to continue.' } }], 'GET /api/classes': [200, { classes: [] }],
      'POST /api/auth/login': [200, { status: 'authenticated', user: ADA }],
    });
    fireEvent.click(await screen.findByRole('link', { name: 'Create a free account' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Back to sign in' }));
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'ada@school.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'long-enough-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByLabelText<HTMLInputElement>('Class code')).value).toBe('K7MQ-4XPT');
  });
  it('explains a code that cannot be right without asking the server', async () => {
    const sent = open('/classes', { 'GET /api/me': [200, ADA], 'GET /api/classes': [200, { classes: [] }] });
    fireEvent.change(await screen.findByLabelText('Class code'), { target: { value: 'ABC' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find class' }));
    expect(screen.getByText(/A class code has 8 letters/)).toBeTruthy();
    expect(sent.some((s) => s.key === 'POST /api/classes/preview')).toBe(false);
  });
});

describe('the question bank', () => {
  const TOPIC: TopicCoverage = { topicId: 'mathematics.ss2.sets', name: 'Sets', subject: 'Mathematics', level: 'SS 2', questions: 6, pending: 1, toCheck: 0, quizReady: true };
  const TEXT = { difficulty: 2 as const, prompt: 'How many subsets has a set of 3?', options: ['8', '6', '9', '3'], explanation: 'Two choices for each member: 2 x 2 x 2.' };
  const DRAFT: Draft = { id: 'd1', ...TEXT, numeric: null, check: { status: 'unchecked', note: '' }, source: 'ai', status: 'pending', reviewNote: '' };
  const bank = (topic: TopicCoverage) => open('/questions', {
    ...ROUTES, 'GET /api/authoring/coverage': [200, { topics: [topic] }], 'GET /api/authoring/drafts': [200, { drafts: [DRAFT], page: 1, pages: 1, total: 1 }],
    'POST /api/authoring/drafts/d1/review': [200, DRAFT], 'GET /api/authoring/bank': [200, { questions: [{ id: 'q9', ...TEXT, checked: false }] }], 'POST /api/authoring/bank/q9': [200, { ok: true }],
  });
  it('needs a reason to reject, and none to approve', async () => {
    const sent = bank(TOPIC);
    fireEvent.click(await screen.findByRole('button', { name: 'Choose Sets, SS 2' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    expect(screen.getByText(/Say briefly why/)).toBeTruthy();
    expect(sent.some((s) => s.key.endsWith('/review'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(sent.find((s) => s.key.endsWith('/review'))?.body).toEqual({ decision: 'approve', note: '' }));
  });
  it('lets a teacher take a starter question out after asking', async () => {
    const sent = bank({ ...TOPIC, pending: 0, toCheck: 1 });
    fireEvent.click(await screen.findByRole('button', { name: 'Choose Sets, SS 2' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw from quizzes' }));
    expect(sent.some((s) => s.key.endsWith('/bank/q9'))).toBe(false);
    fireEvent.change(screen.getByLabelText(/What is wrong with it/), { target: { value: 'Unclear' } });
    fireEvent.click(screen.getByRole('button', { name: 'Yes, withdraw it' }));
    await waitFor(() => expect(sent.find((s) => s.key.endsWith('/bank/q9'))?.body).toEqual({ topicId: TOPIC.topicId, decision: 'withdraw', note: 'Unclear' }));
  });
});
