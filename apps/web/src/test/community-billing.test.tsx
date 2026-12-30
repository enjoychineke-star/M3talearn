import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveFor } from '../lib/leave';
import type { Access, BillingPage, Post } from '../lib/types';
import { ADA, open, type Answer } from './open';

vi.mock('../lib/leave', () => ({ leaveFor: vi.fn() }));
beforeEach(() => void vi.mocked(leaveFor).mockClear());
afterEach(cleanup);

const REF = `m3ta-${'a'.repeat(32)}`;
const PAY_URL = 'https://checkout.paystack.com/abc';
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000 - 60_000).toISOString();
const ACCESS: Access = { state: 'trial', allowed: true, until: inDays(10), school: null };
const PLAN: BillingPage = { enabled: true, testMode: false, trialDays: 14, periodDays: 30, price: { studentKobo: 350_000, seatKobo: 200_000 }, access: ACCESS, school: null, orders: [] };
const TEACHER = { ...ADA, id: 't1', name: 'Ben Eze', role: 'teacher', level: null };
const me = (routes: Record<string, Answer>, user: object = ADA): Record<string, Answer> => ({ 'GET /api/me': [200, user], 'GET /api/access': [200, ACCESS], ...routes });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const bodies = (sent: { key: string; body: unknown }[], key: string) => sent.filter((s) => s.key === key).map((s) => s.body);

describe('plans', () => {
  it('shows the price and sends the student to Paystack', async () => {
    const sent = open('/billing', me({ 'GET /api/plan': [200, PLAN], 'POST /api/payments/checkout': [200, { reference: REF, url: PAY_URL }] }));
    await screen.findByText('₦3,500');
    expect(screen.getByText('Ask your parent or guardian before you pay.')).toBeTruthy();
    press('Pay for 30 days');
    await waitFor(() => expect(leaveFor).toHaveBeenCalledWith(PAY_URL));
    expect(bodies(sent, 'POST /api/payments/checkout')).toEqual([{ kind: 'renew', seats: 1 }]);
  });

  it('gives a link for a parent without leaving the page', async () => {
    open('/billing', me({ 'GET /api/plan': [200, PLAN], 'POST /api/payments/checkout': [200, { reference: REF, url: PAY_URL }] }));
    await screen.findByText('₦3,500');
    press('Get a link for a parent');
    expect((await screen.findByLabelText<HTMLInputElement>('Link for your parent or guardian')).value).toBe(PAY_URL);
    expect(leaveFor).not.toHaveBeenCalled();
  });

  it('says why a payment could not start', async () => {
    open('/billing', me({ 'GET /api/plan': [200, PLAN], 'POST /api/payments/checkout': [503, { error: { code: 'unavailable', message: 'We could not reach Paystack. You have not been charged.' } }] }));
    await screen.findByText('₦3,500');
    press('Pay for 30 days');
    await screen.findByText(/You have not been charged/);
    expect(leaveFor).not.toHaveBeenCalled();
  });

  it('works out a school’s total, and only the days left for added places', async () => {
    const school = { name: 'Greenfield', students: 40, seats: 0, until: null, arranged: false };
    open('/billing', me({ 'GET /api/plan': [200, { ...PLAN, access: { ...ACCESS, state: 'open' }, school }] }, TEACHER));
    await screen.findByText('₦80,000');
    type('Number of students', '3.5');
    press('Pay with Paystack');
    await screen.findByText('Enter a whole number from 1 to 5,000.');
    cleanup();
    open('/billing', me({ 'GET /api/plan': [200, { ...PLAN, access: { ...ACCESS, state: 'open' }, school: { ...school, seats: 38, until: inDays(15) } }] }, TEACHER));
    await screen.findByText(/2 students have no place/);
    expect((screen.getByLabelText('Places to add') as HTMLInputElement).value).toBe('2');
    expect(screen.getAllByText('₦2,000')).toHaveLength(2); // the price of one place, and two places for half the time
  });

  it('sells nothing while payments are off', async () => {
    open('/billing', me({ 'GET /api/access': [200, { ...ACCESS, state: 'open', until: null }], 'GET /api/plan': [200, { ...PLAN, enabled: false, access: { ...ACCESS, state: 'open', until: null } }] }));
    await screen.findByText('Everything is open');
    expect(screen.queryByRole('button', { name: /Pay/ })).toBeNull();
  });

  it('confirms a payment for a parent who has no account', async () => {
    const sent = open(`/paid/${REF}`, { 'GET /api/me': [401, { error: { code: 'unauthorized', message: 'x' } }], [`POST /api/payments/${REF}/confirm`]: [200, { status: 'paid' }] });
    await screen.findByRole('heading', { name: 'Payment received' });
    expect(screen.getByText('You can close this page.')).toBeTruthy();
    expect(sent.some((s) => s.key === `POST /api/payments/${REF}/confirm`)).toBe(true);
    cleanup();
    open(`/paid/${REF}`, me({}));
    await screen.findByRole('heading', { name: 'We do not know this payment' });
  });

  it('warns near the end of the free days, and not before', async () => {
    const notes: Record<string, Answer> = { 'GET /api/notes': [200, { notes: [], limit: 200 }] };
    open('/notes', me(notes));
    await screen.findByText(/No notes yet/);
    expect(screen.queryByRole('link', { name: 'See the plan' })).toBeNull();
    cleanup();
    open('/notes', me({ ...notes, 'GET /api/access': [200, { ...ACCESS, until: inDays(3) }] }));
    await screen.findByText('3 free days left');
  });

  it('shows the way to a plan when something needs one, and keeps what was typed', async () => {
    const routes = me({ 'GET /api/notes': [200, { notes: [], limit: 200 }], 'POST /api/notes': [402, { error: { code: 'plan_required', message: 'Get a plan to carry on with this.' } }] });
    open('/notes', routes);
    await screen.findByText(/No notes yet/);
    routes['GET /api/access'] = [200, { ...ACCESS, state: 'ended', allowed: false }];
    type('Title', 'Osmosis');
    type('Note', 'Water moves.');
    press('Save note');
    await screen.findByText('Your free days are over');
    expect(screen.getByRole('link', { name: 'See the plan' }).getAttribute('href')).toBe('/billing');
    expect((screen.getByLabelText('Note') as HTMLTextAreaElement).value).toBe('Water moves.');
  });
});

const BOLA = { name: 'Bola', level: 'ss1' as const, teacher: false, me: false };
const MINE = { name: 'Ada', level: 'ss2' as const, teacher: false, me: true };
const POST: Post = { id: 'p1', kind: 'question', subject: 'Chemistry', level: 'ss1', title: 'Why does ice float?', body: '', cardCount: 0, correct: null, total: null, solved: false, status: 'visible', createdAt: new Date().toISOString(), helpful: 0, voted: false, answers: 1, author: BOLA };
const HOME = { agreed: true, mutedUntil: null, subjects: ['Chemistry', 'Physics'], helpers: [] };
const feed = (posts: Post[], next: number | null = null): Answer => [200, { posts, next }];
const page = (post: Partial<Post> & { cards?: unknown }, answers: unknown[] = [], challenge: unknown = null): Answer => [200, { post: { cards: null, ...POST, ...post }, answers, challenge }];
const COMMUNITY = me({ 'GET /api/community': [200, HOME], 'GET /api/community/posts': feed([POST]), 'GET /api/community/blocks': [200, { blocked: [] }] });

describe('the community', () => {
  it('asks for the rules to be accepted before anyone can post', async () => {
    const routes: Record<string, Answer> = { ...COMMUNITY, 'GET /api/community': [200, { ...HOME, agreed: false }], 'POST /api/community/agree': [200, { agreed: true }] };
    open('/community', routes);
    await screen.findByText('Before you post');
    await screen.findByText('Why does ice float?');
    expect(screen.queryByRole('button', { name: 'New post' })).toBeNull();
    routes['GET /api/community'] = [200, HOME];
    press('I will follow the rules');
    await screen.findByRole('button', { name: 'New post' });
  });

  it('posts a question, and shows the server’s reason when it is refused', async () => {
    const routes: Record<string, Answer> = { ...COMMUNITY, 'POST /api/community/posts': [422, { error: { code: 'validation', message: 'x', fields: { body: 'Take out the phone number.' } } }], 'GET /api/community/posts/p2': page({ id: 'p2', author: MINE }) };
    const sent = open('/community', routes);
    fireEvent.click(await screen.findByRole('button', { name: 'New post' }));
    press('Ask a question');
    expect(screen.getByText('Write your question (at least 5 characters).')).toBeTruthy();
    type('Your question', 'What is a mole?');
    fireEvent.change(document.getElementById('subject') as HTMLElement, { target: { value: 'Chemistry' } });
    type('More detail (optional)', '0803 123 4567');
    press('Ask a question');
    await screen.findByText('Take out the phone number.');
    routes['POST /api/community/posts'] = [201, { id: 'p2' }];
    type('More detail (optional)', '');
    press('Ask a question');
    await screen.findByRole('heading', { name: 'Why does ice float?', level: 1 });
    expect(bodies(sent, 'POST /api/community/posts').at(-1)).toEqual({ kind: 'question', subject: 'Chemistry', title: 'What is a mole?', body: '' });
  });

  it('answers a cry for help with help', async () => {
    open('/community', { ...COMMUNITY, 'POST /api/community/posts': [201, { held: true, message: 'Tell an adult you trust, or call 112.' }] });
    fireEvent.click(await screen.findByRole('button', { name: 'New post' }));
    type('Your question', 'I cannot go on');
    fireEvent.change(document.getElementById('subject') as HTMLElement, { target: { value: 'Chemistry' } });
    press('Ask a question');
    await screen.findByText('Tell an adult you trust, or call 112.');
  });

  it('adds older posts below, and starts afresh with a new filter', async () => {
    const routes: Record<string, Answer> = { ...COMMUNITY, 'GET /api/community/posts': feed([POST], 5) };
    open('/community', routes);
    await screen.findByText('Why does ice float?');
    routes['GET /api/community/posts'] = feed([{ ...POST, id: 'p0', title: 'An older one' }]);
    press('Show older posts');
    await screen.findByText('An older one');
    expect(screen.getByText('Why does ice float?')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show older posts' })).toBeNull();
    routes['GET /api/community/posts'] = feed([]);
    type('Class', 'jss1');
    await screen.findByText('Nothing here matches that.');
    expect(screen.queryByText('An older one')).toBeNull();
  });

  it('reports with a reason, and never offers to report oneself', async () => {
    const sent = open('/community/p1', { ...COMMUNITY, 'GET /api/community/posts/p1': page({}, [{ id: 'a1', body: 'It is less dense.', author: MINE, createdAt: POST.createdAt, helpful: 0, voted: false, accepted: false }]), 'POST /api/community/report': [200, { hidden: false }] });
    await screen.findByText('It is less dense.');
    expect(screen.getAllByRole('button', { name: 'Report or block' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(1);
    press('Report or block');
    press('Send report');
    expect(screen.getByText('Choose what is wrong.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('It is rude, or bullying someone'));
    press('Send report');
    await screen.findByText('Thank you. An admin will look at it.');
    expect(bodies(sent, 'POST /api/community/report')).toEqual([{ type: 'post', id: 'p1', reason: 'rude', detail: '' }]);
  });

  it('shows text as text, whatever it contains', async () => {
    open('/community/p1', { ...COMMUNITY, 'GET /api/community/posts/p1': page({ body: '<img src=x onerror=alert(1)>' }) });
    await screen.findByText('<img src=x onerror=alert(1)>');
    expect(document.querySelector('img')).toBeNull();
  });

  it('starts a challenge and goes to the quiz', async () => {
    const sent = open('/community/p1', { ...COMMUNITY, 'GET /api/community/posts/p1': page({ kind: 'challenge', correct: 6, total: 10 }, [], { results: [{ ...BOLA, name: 'Chi', correct: 8, total: 10 }], mine: null, started: false }), 'POST /api/community/posts/p1/take': [200, { quizId: 'q1' }], 'GET /api/quizzes/topics': [200, { confidence: { percent: 0, delta: 0 }, topics: [] }] });
    await screen.findByText('8 of 10 · beat it');
    press('Take the challenge');
    await screen.findByRole('heading', { name: 'Quizzes', level: 1 });
    expect(sent.some((s) => s.key === 'POST /api/community/posts/p1/take')).toBe(true);
  });
});

describe('admin pages for both', () => {
  const ROOT = { ...ADA, id: 'a1', name: 'Root Admin', role: 'admin', level: null };
  const ADMIN: Record<string, Answer> = {
    'GET /api/me': [200, ROOT], 'GET /api/admin/audit': [200, { entries: [] }],
    'GET /api/admin/overview': [200, { currency: 'NGN', schools: { total: 1, active: 1 }, teachers: { total: 4, active: 3 }, students: { total: 50, activeThisWeek: 12 }, mrrCents: 0 }],
  };

  it('needs two presses to remove a post, and can stop its author posting', async () => {
    const item = { type: 'post', id: 'p1', title: 'Bad one', text: 'Rude words', status: 'hidden', unsafe: false, author: 'Bola Ade', level: 'ss1', teacher: false, createdAt: POST.createdAt, reports: [{ reason: 'rude', detail: 'He insulted me', by: 'user' }] };
    const sent = open('/dashboard?tab=community', { ...ADMIN, 'GET /api/admin/community': [200, { items: [item], muted: [] }], 'POST /api/admin/community/review': [200, { ok: true }] });
    await screen.findByText('Rude words');
    type('If you remove it', '7');
    press('Remove it: Bad one');
    expect(bodies(sent, 'POST /api/admin/community/review')).toEqual([]);
    press('Press again to remove: Bad one');
    await screen.findByText('Removed.');
    expect(bodies(sent, 'POST /api/admin/community/review')).toEqual([{ type: 'post', id: 'p1', action: 'remove', muteDays: 7 }]);
  });

  it('shows AI tutor answers students reported, and closes one', async () => {
    const item = { id: 'r1', reason: 'unsafe', detail: 'It scared me', question: 'What is fire?', answer: 'Something odd', student: 'Bola Ade', level: 'jss2', createdAt: POST.createdAt };
    const sent = open('/dashboard?tab=community', { ...ADMIN, 'GET /api/admin/community': [200, { items: [], muted: [] }], 'GET /api/admin/tutor-reports': [200, { items: [item] }], 'POST /api/admin/tutor-reports/r1/close': [200, { ok: true }] });
    await screen.findByText('It scared me');
    press('Close the report from Bola Ade');
    await screen.findByText('Closed.');
    expect(bodies(sent, 'POST /api/admin/tutor-reports/r1/close')).toHaveLength(1);
  });

  it('lists payments and checks one with Paystack', async () => {
    const order = { id: 'o1', reference: REF, kind: 'renew', forSchool: false, seats: 1, amountKobo: 350_000, status: 'pending', testMode: false, createdAt: POST.createdAt, paidAt: null, startsAt: null, endsAt: null, checkoutUrl: null, payer: 'Ada Okafor', school: null, channel: null };
    const sent = open('/dashboard?tab=payments', { ...ADMIN, 'GET /api/admin/payments': [200, { enabled: true, testMode: false, total: 1, page: 1, pageSize: 20, items: [order] }], 'POST /api/admin/payments/o1/check': [200, { status: 'paid' }] });
    await screen.findByRole('rowheader', { name: /Ada Okafor/ });
    press(/^Check with Paystack/);
    await screen.findByText('Paystack says: paid.');
    expect(sent.some((s) => s.key === 'POST /api/admin/payments/o1/check')).toBe(true);
  });
});
