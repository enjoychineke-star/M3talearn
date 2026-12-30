import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ExamOverview, ExamReview, ExamYear, Guidance, Paper } from '../lib/types';
import { ADA, open } from './open';

afterEach(cleanup);

const HOME: ExamOverview = { open: true, papers: { full: { english: 60, other: 40, minutes: 120 }, short: { english: 15, other: 15, minutes: 40 } }, subjects: ['Physics', 'Chemistry', 'Biology'], waec: { questions: 50, minutes: 60, subjects: ['Physics', 'Civic Education'] }, path: { open: false, questions: 36, minutes: 40 }, current: null, history: [] };
const question = (number: number, prompt: string) => ({ number, prompt, options: ['one', 'two', 'three', 'four'], chosen: null });

describe('moving between the parts of a paper', () => {
  const paper: Paper = { id: 'e1', kind: 'path', secondsLeft: 2400, sections: [{ subject: 'Science', from: 0, count: 2 }, { subject: 'Arts', from: 2, count: 1 }], questions: [question(1, 'First'), question(2, 'Second'), question(3, 'Third')] };
  it('opens the first question of each part, and names the right part', async () => {
    const sent = open('/path/finder', { 'GET /api/me': [200, { ...ADA, level: 'jss3' }], 'GET /api/exams': [200, { ...HOME, open: false, path: { ...HOME.path, open: true } }], 'POST /api/exams': [200, { paper }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Start the Path Finder' }));
    await screen.findByText('First');
    expect(sent.find((s) => s.key === 'POST /api/exams')?.body).toEqual({ kind: 'path' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('button', { name: 'Science' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Arts' }));
    expect(screen.getByText('Third')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Science' }));
    expect(screen.getByText('First')).toBeTruthy();
  });
  it('is closed to other classes', async () => {
    open('/path/finder', { 'GET /api/me': [200, ADA], 'GET /api/exams': [200, HOME] });
    await screen.findByRole('heading', { name: 'Path Finder opens in JSS 3' });
  });
});

describe('my exam year', () => {
  const SS3 = { ...ADA, level: 'ss3' };
  const YEAR: ExamYear = { today: '2027-01-01', track: 'science', goals: { waecOn: '2027-01-11', jambOn: null, jambTarget: 280 }, subjects: [{ subject: 'Physics', grade: 'B3', score: 68, papers: 2, quiz: 60 }, { subject: 'Biology', grade: null, score: null, papers: 0, quiz: 55 }], credits: 1, creditsNeeded: 5, courses: [{ id: 'medicine', name: 'Medicine and Surgery', subjects: [{ subject: 'Physics', grade: 'B3', credit: true }, { subject: 'Biology', grade: null, credit: false }], ready: false }], next: ['Biology'], jamb: { last: 214, best: 230 } };
  it('shows the days left, the gap to the target and what a course needs, and saves goals', async () => {
    const sent = open('/exam-year', { 'GET /api/me': [200, SS3], 'GET /api/guidance/exam-year': [200, YEAR], 'PUT /api/guidance/exam-year': [200, { ...YEAR, goals: { ...YEAR.goals, jambTarget: 300 } }] });
    await screen.findByText('10 days to go');
    expect(screen.getByText(/66 more to go/)).toBeTruthy();
    expect(screen.getByText('1 of 2 subjects at credit so far.')).toBeTruthy();
    const target = screen.getByLabelText('My JAMB target');
    fireEvent.change(target, { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Enter a target from 100 to 400.');
    expect(sent.some((s) => s.key.startsWith('PUT'))).toBe(false);
    fireEvent.change(target, { target: { value: '300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('300 of 400');
    expect(sent.find((s) => s.key.startsWith('PUT'))?.body).toEqual({ waecOn: '2027-01-11', jambOn: null, jambTarget: 300 });
  });
  it('leads to a WAEC paper with the subject already chosen, and ends in a grade', async () => {
    const review: ExamReview = { id: 'w1', kind: 'waec', finishedAt: '2027-01-01T10:00:00Z', grade: 'B3', result: { total: 68, outOf: 100, correct: 34, answered: 50, questions: 50, minutes: 44, subjects: [{ subject: 'Civic Education', score: 68, correct: 34, count: 50 }], revise: [] }, sections: [{ subject: 'Civic Education', from: 0, count: 1 }], questions: [] };
    const paper: Paper = { id: 'w1', kind: 'waec', secondsLeft: 3600, sections: review.sections, questions: [question(1, 'What is a right?')] };
    const sent = open('/waec?subject=Civic%20Education', { 'GET /api/me': [200, SS3], 'GET /api/exams': [200, HOME], 'POST /api/exams': [200, { paper }], 'POST /api/exams/w1/finish': [200, review], 'GET /api/exams/w1': [200, review] });
    expect((await screen.findByLabelText<HTMLInputElement>('Civic Education')).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Start the paper' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Finish the paper' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish and mark' }));
    await screen.findByRole('heading', { name: 'That is about a B3' });
    expect(sent.find((s) => s.key === 'POST /api/exams')?.body).toEqual({ kind: 'waec', subjects: ['Civic Education'] });
    expect(screen.getByRole('link', { name: 'See my exam year' })).toBeTruthy();
  });
});

describe('the dream in junior classes', () => {
  const view: Guidance = { stage: 'junior', interests: [], track: null, chosen: [], quizzed: 2, streams: [], courses: [], finder: { dreams: [{ id: 'law', name: 'Law', field: 'Law and government', work: 'Lawyer' }], dream: null, goal: '', aim: 60, test: null, advice: { state: 'start', title: 'Let’s find your path', text: 'Fill in all three.', steps: ['Take the Path Finder.'], near: [] } } };
  const chosen: Guidance = { ...view, finder: { ...view.finder!, goal: 'Justice', dream: { id: 'law', name: 'Law', work: 'Lawyer', streams: ['arts'], foundation: [{ subject: 'English Language', score: 48, leadsTo: ['Literature in English'] }] }, test: { scores: { science: 75, arts: 50, commercial: 42 }, finishedAt: '2027-01-01T10:00:00Z' }, advice: { state: 'differ', title: 'Your dream and your marks point different ways', text: 'That is not a “no”.', steps: ['Raise English Language.'], near: ['Psychology'] } } };
  it('saves a dream and shows what it needs', async () => {
    const sent = open('/path', { 'GET /api/me': [200, { ...ADA, level: 'jss3' }], 'GET /api/guidance': [200, view], 'PUT /api/guidance/dream': [200, chosen] });
    await screen.findByRole('link', { name: 'Take the Path Finder' });
    fireEvent.change(screen.getByLabelText('I want to study'), { target: { value: 'law' } });
    fireEvent.change(screen.getByLabelText(/My goal/), { target: { value: 'Justice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save my dream' }));
    await screen.findByRole('heading', { name: 'Your dream and your marks point different ways' });
    expect(sent.find((s) => s.key === 'PUT /api/guidance/dream')?.body).toEqual({ dream: 'law', goal: 'Justice' });
    expect(screen.getByText('48%, aim for 60%')).toBeTruthy();
    expect(screen.getByText(/Psychology/)).toBeTruthy();
  });
  it('does not send JSS 1 to the Path Finder', async () => {
    open('/path', { 'GET /api/me': [200, { ...ADA, level: 'jss1' }], 'GET /api/guidance': [200, view] });
    await screen.findByLabelText('I want to study');
    await waitFor(() => expect(screen.queryByRole('link', { name: /Path Finder/ })).toBeNull());
  });
});
