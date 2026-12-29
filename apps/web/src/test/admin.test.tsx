import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { toCsv } from '../lib/csv';
import type { AdminSchool, AdminTeacher } from '../lib/types';
import { ADA, open, type Answer } from './open';

afterEach(cleanup);

const ROOT = { ...ADA, id: 'a1', name: 'Root Admin', role: 'admin', level: null };
const page = <T,>(items: T[], total = items.length) => ({ items, total, page: 1, pageSize: 20 });
const SCHOOL: AdminSchool = { id: 's1', name: 'Greenfield College', city: 'Lagos', country: 'Nigeria', plan: 'school', status: 'active', seats: 200, teachers: 3, students: 40, avgScore: 64, createdAt: '2026-12-01T00:00:00Z' };
const BEN: AdminTeacher = { id: 't1', name: 'Ben Eze', school: 'Greenfield College', classes: 2, students: 30, lastActiveDays: 1, status: 'active' };
const ROUTES: Record<string, Answer> = {
  'GET /api/me': [200, ROOT],
  'GET /api/admin/overview': [200, { currency: 'NGN', schools: { total: 1, active: 1 }, teachers: { total: 4, active: 3 }, students: { total: 50, activeThisWeek: 12 }, mrrCents: 8_000_000 }],
  'GET /api/admin/audit': [200, { entries: [{ id: '1', at: '2026-12-20T10:00:00Z', actor: 'Root Admin', action: 'Added school Greenfield College' }] }],
  'GET /api/admin/schools': [200, page([SCHOOL])],
  'GET /api/admin/teachers': [200, page([BEN])],
  'GET /api/admin/school-options': [200, { schools: [{ id: 's1', name: 'Greenfield College' }, { id: 's2', name: 'Hillcrest Academy' }] }],
  'GET /api/admin/announcements': [200, { announcements: [] }],
};
const keys = (sent: { key: string }[]) => sent.map((s) => s.key);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('the admin dashboard', () => {
  it('is an admin’s first page, with the totals, the schools and the activity log', async () => {
    open('/', ROUTES);
    await screen.findByRole('rowheader', { name: /Greenfield College/ });
    expect(screen.getByText('₦80,000')).toBeTruthy();
    expect(screen.getByText('12 active this week')).toBeTruthy();
    expect(screen.getByText(/added school Greenfield College/)).toBeTruthy();
  });

  it('is not shown to students, and nothing is asked of the server for them', async () => {
    const sent = open('/dashboard?tab=teachers', { 'GET /api/me': [200, ADA] });
    await waitFor(() => expect(keys(sent)).toContain('GET /api/announcements'));
    expect(keys(sent).filter((k) => k.includes('/admin/'))).toEqual([]);
  });

  it('adds a school after checking the details', async () => {
    const sent = open('/dashboard', { ...ROUTES, 'POST /api/admin/schools': [200, { id: 's9', name: 'Riverside' }] });
    await screen.findByRole('rowheader', { name: /Greenfield/ });
    press('Add a school');
    press('Add school');
    expect(screen.getByText('Use at least 2 characters.')).toBeTruthy();
    expect(keys(sent)).not.toContain('POST /api/admin/schools');
    type('School name', ' Riverside ');
    type('City', 'Ibadan');
    type('Student places', '120');
    press('Add school');
    await screen.findByText('Riverside added.');
    expect(sent.find((s) => s.key === 'POST /api/admin/schools')?.body).toMatchObject({ city: 'Ibadan', country: 'Nigeria', plan: 'school', status: 'trial', seats: 120 });
  });

  it('keeps what was typed when the server says no', async () => {
    open('/dashboard', { ...ROUTES, 'PUT /api/admin/schools/s1': [409, { error: { code: 'conflict', message: 'A school with that name already exists.' } }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Greenfield College' }));
    type('School name', 'Hillcrest Academy');
    press('Save school');
    await screen.findByText('A school with that name already exists.');
    expect((screen.getByLabelText('School name') as HTMLInputElement).value).toBe('Hillcrest Academy');
  });

  it('needs two presses to suspend someone', async () => {
    const sent = open('/dashboard?tab=teachers', { ...ROUTES, 'POST /api/admin/teachers/t1/status': [200, { id: 't1', status: 'suspended' }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend: Ben Eze' }));
    expect(keys(sent)).not.toContain('POST /api/admin/teachers/t1/status');
    press('Press again to suspend: Ben Eze');
    await screen.findByText('Ben Eze suspended.');
    expect(sent.find((s) => s.key === 'POST /api/admin/teachers/t1/status')?.body).toEqual({ status: 'suspended' });
  });

  it('adds a teacher by email, and moves one to another school', async () => {
    const sent = open('/dashboard?tab=teachers', { ...ROUTES, 'POST /api/admin/teachers': [200, { id: 't2', name: 'Tola Ade' }], 'PUT /api/admin/teachers/t1/school': [200, { ok: true }] });
    await screen.findByRole('rowheader', { name: 'Ben Eze' });
    press('Add a teacher');
    type('Full name', 'Tola Ade');
    type('Email', 'nope');
    press('Add and send email');
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    type('Email', 'tola@school.test');
    press('Add and send email');
    await screen.findByText(/Tola Ade added/);
    expect(sent.find((s) => s.key === 'POST /api/admin/teachers')?.body).toEqual({ name: 'Tola Ade', email: 'tola@school.test' });
    press('Change school: Ben Eze');
    const form = screen.getByRole('form', { name: /Change school for Ben Eze/ });
    const box = within(form).getByLabelText('School') as HTMLSelectElement;
    expect(box.value).toBe('s1');
    fireEvent.change(box, { target: { value: 's2' } });
    press('Save school');
    await screen.findByText('Ben Eze is now in Hillcrest Academy.');
    expect(sent.find((s) => s.key === 'PUT /api/admin/teachers/t1/school')?.body).toEqual({ schoolId: 's2' });
  });

  it('publishes to one school only once a school is chosen', async () => {
    const sent = open('/dashboard?tab=announcements', { ...ROUTES, 'POST /api/admin/announcements': [200, { audienceLabel: 'Hillcrest Academy' }] });
    await screen.findByText('You have not published any announcements yet.');
    type('Title', 'Mock week');
    type('Message', 'Mocks start on Monday at 9.');
    type('Send to', 'school');
    press('Publish announcement');
    expect(screen.getByText('Choose which school should see it.')).toBeTruthy();
    await screen.findByRole('option', { name: 'Hillcrest Academy' });
    type('School', 's2');
    press('Publish announcement');
    await screen.findByText('Published to Hillcrest Academy.');
    expect(sent.find((s) => s.key === 'POST /api/admin/announcements')?.body).toEqual({ title: 'Mock week', body: 'Mocks start on Monday at 9.', audience: 'school', schoolId: 's2', level: 'info' });
  });

  it('makes a spreadsheet file in which nobody’s name can run as a formula', () => {
    expect(toCsv(['Name', 'Score'], [['=HYPERLINK("x")', -4], ['Eze, Ben', 70]])).toBe('\ufeffName,Score\r\n"\'=HYPERLINK(""x"")",-4\r\n"Eze, Ben",70\r\n');
  });
});
