import { subscriptionsSince } from './billing.js';
import { allPeople } from './people.js';
import { revenue } from './revenue.js';
import { schoolsSince } from './schools.js';
import { PLAN_LABEL, type ReportRange, type ReportType } from './schemas.js';
import { DAY_MS, MAX_ROWS, type AdminDeps } from './shared.js';

export interface Report {
  title: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  generatedAt: string;
}

const RANGE_DAYS: Readonly<Record<Exclude<ReportRange, 'all'>, number>> = { '30d': 30, '90d': 90, '12m': 365 };
export const rangeLabel = (range: ReportRange): string => (range === 'all' ? 'all time' : `last ${range}`);

const day = (d: Date | string): string => (typeof d === 'string' ? d : d.toISOString()).slice(0, 10);
/** Cell text is capped so one odd name cannot break the page's validation. */
const cell = (s: string): string => s.slice(0, 400);
const money = (cents: number): string => (cents / 100).toFixed(2);

export async function buildReport(deps: AdminDeps, type: ReportType, range: ReportRange): Promise<Report> {
  const now = deps.now();
  const since = range === 'all' ? null : new Date(now.getTime() - RANGE_DAYS[range] * DAY_MS);
  const cur = deps.config.billingCurrency;
  let title: string;
  let columns: string[];
  let rows: Array<Array<string | number>>;
  switch (type) {
    case 'schools': {
      title = 'Schools';
      columns = ['School', 'City', 'Country', 'Plan', 'Status', 'Seats', 'Teachers', 'Students', 'Average score', 'Joined'];
      rows = (await schoolsSince(deps, since, MAX_ROWS)).map((s) => [cell(s.name), cell(s.city), cell(s.country), PLAN_LABEL[s.plan], s.status, s.seats, s.teachers, s.students, s.avgScore ?? '', day(s.createdAt)]);
      break;
    }
    case 'teachers': {
      title = 'Teachers';
      columns = ['Teacher', 'School', 'Classes', 'Students', 'Days since active', 'Status', 'Joined'];
      rows = (await allPeople(deps, 'teacher', since)).teachers.map((t) => [cell(t.name), cell(t.schoolId === 'none' ? '' : t.school), t.classes, t.students, t.lastActiveDays, t.status, day(t.joined)]);
      break;
    }
    case 'students': {
      title = 'Students';
      columns = ['Student', 'School', 'Grade', 'Average score', 'Days since active', 'Plan', 'Status', 'Joined'];
      rows = (await allPeople(deps, 'student', since)).students.map((s) => [cell(s.name), cell(s.school ?? 'Independent'), s.grade, s.average ?? '', s.lastActiveDays, PLAN_LABEL[s.plan], s.status, day(s.joined)]);
      break;
    }
    case 'subscriptions': {
      title = 'Subscriptions';
      columns = ['Subscriber', 'Type', 'Plan', 'Seats', `Monthly amount (${cur})`, 'Status', 'Renews', 'Started'];
      rows = (await subscriptionsSince(deps, since)).map((s) => [cell(s.subscriber), s.type, PLAN_LABEL[s.plan], s.seats, money(s.amountCents), s.status, s.renewsAt === null ? '' : day(s.renewsAt), day(s.startedAt)]);
      break;
    }
    case 'revenue': {
      title = 'Revenue';
      columns = ['Month', `Revenue (${cur})`];
      const r = await revenue(deps);
      rows = r.months.filter((m) => since === null || Date.parse(`${m.month}-28T00:00:00Z`) >= since.getTime()).map((m) => [m.label, money(m.amountCents)]);
      break;
    }
  }
  return { title, columns, rows: rows.slice(0, MAX_ROWS), generatedAt: now.toISOString() };
}
