import { UUID_RE } from '../../platform/crypto.js';
import { conflict, notFound, validation } from '../../platform/errors.js';
import { isUniqueViolation } from '../../platform/db.js';
import { PLANS, SUB_STATUSES, type ListQuery, type Plan } from './schemas.js';
import { lastPage, likePattern, MAX_ROWS, oneOf, PAGE_SIZE, pageOfList, sortDirection, Where, type AdminDeps, type Page } from './shared.js';

export type SubStatus = (typeof SUB_STATUSES)[number];

export interface SubscriptionRow {
  id: string;
  subscriber: string;
  type: 'school' | 'student';
  plan: Plan;
  seats: number;
  amountCents: number;
  status: SubStatus;
  renewsAt: string | null;
  startedAt: string;
}

interface SubDb {
  id: string;
  subscriber_type: 'school' | 'student';
  subscriber_id: string;
  plan: Plan;
  seats: number;
  amount_cents: number;
  status: SubStatus;
  renews_at: Date | null;
  started_at: Date;
  school_name: string | null;
}

const TIER = `CASE b.plan WHEN 'free' THEN 0 WHEN 'pro' THEN 1 WHEN 'school' THEN 2 ELSE 3 END`;
const SQL_SORTS: Readonly<Record<string, string>> = {
  plan: TIER,
  amount: 'b.amount_cents',
  status: 'b.status',
  renews: `coalesce(b.renews_at, 'infinity'::timestamptz)`,
};

const SELECT = `
  SELECT b.id, b.subscriber_type, b.subscriber_id, b.plan, b.seats, b.amount_cents, b.status, b.renews_at, b.started_at, s.name AS school_name
    FROM subscriptions b LEFT JOIN schools s ON b.subscriber_type = 'school' AND s.id = b.subscriber_id`;

async function toRows(deps: AdminDeps, rows: readonly SubDb[]): Promise<SubscriptionRow[]> {
  const names = await deps.auth.userNames(rows.filter((r) => r.subscriber_type === 'student').map((r) => r.subscriber_id));
  return rows.map((r) => ({
    id: r.id,
    subscriber: (r.subscriber_type === 'school' ? r.school_name : names.get(r.subscriber_id)) ?? (r.subscriber_type === 'school' ? 'Deleted school' : 'Former student'),
    type: r.subscriber_type,
    plan: r.plan,
    seats: r.seats,
    amountCents: r.amount_cents,
    status: r.status,
    renewsAt: r.status === 'canceled' || r.renews_at === null ? null : r.renews_at.toISOString(),
    startedAt: r.started_at.toISOString(),
  }));
}

export async function listSubscriptions(deps: AdminDeps, q: ListQuery): Promise<Page<SubscriptionRow>> {
  const status = oneOf(q.status, SUB_STATUSES, 'status');
  const plan = oneOf(q.filter, PLANS, 'filter');
  const sortKey = q.sort === '' ? 'subscriber' : q.sort;
  if (sortKey !== 'subscriber' && !SQL_SORTS[sortKey]) throw validation('Some of the details look wrong.', { sort: 'Use one of: subscriber, plan, amount, status, renews.' });

  const where = new Where();
  if (status !== '') where.add((b) => `b.status = ${b(status)}`);
  if (plan !== '') where.add((b) => `b.plan = ${b(plan)}`);
  if (q.q !== '') {
    const studentIds = (await deps.auth.directory({ role: 'student', q: q.q, sort: 'name', dir: 'asc', limit: MAX_ROWS, offset: 0 })).rows.map((r) => r.id);
    where.add((b) => `((b.subscriber_type = 'school' AND s.name ILIKE ${b(likePattern(q.q))}) OR (b.subscriber_type = 'student' AND b.subscriber_id = ANY(${b(studentIds)}::uuid[])))`);
  }

  if (sortKey === 'subscriber') {
    // Student names live in the auth module, so this sort happens here over at most MAX_ROWS subscriptions.
    const limit = where.bind(MAX_ROWS);
    const rows = await toRows(deps, await deps.db.query<SubDb>(`${SELECT} WHERE ${where.sql} ORDER BY b.id LIMIT ${limit}`, where.params));
    const sign = q.dir === 'desc' ? -1 : 1;
    rows.sort((a, b) => a.subscriber.localeCompare(b.subscriber) * sign || a.id.localeCompare(b.id));
    return pageOfList(rows, q.page);
  }

  const total = (await deps.db.first<{ n: number }>(`SELECT count(*) AS n FROM subscriptions b LEFT JOIN schools s ON b.subscriber_type = 'school' AND s.id = b.subscriber_id WHERE ${where.sql}`, where.params))?.n ?? 0;
  const at = Math.min(q.page, lastPage(total));
  const limit = where.bind(PAGE_SIZE);
  const offset = where.bind((at - 1) * PAGE_SIZE);
  const rows = await deps.db.query<SubDb>(`${SELECT} WHERE ${where.sql} ORDER BY ${SQL_SORTS[sortKey]} ${sortDirection(q.dir)}, b.id LIMIT ${limit} OFFSET ${offset}`, where.params);
  return { items: await toRows(deps, rows), total, page: at, pageSize: PAGE_SIZE };
}

export async function subscriptionsSince(deps: AdminDeps, since: Date | null): Promise<SubscriptionRow[]> {
  const rows = await deps.db.query<SubDb>(`${SELECT} WHERE ($1::timestamptz IS NULL OR b.started_at >= $1) ORDER BY b.started_at DESC, b.id LIMIT $2`, [since, MAX_ROWS]);
  return toRows(deps, rows);
}

export interface NewSubscription {
  readonly subscriberType: 'school' | 'student';
  readonly subscriberId: string;
  readonly plan: Exclude<Plan, 'free'>;
  readonly seats?: number;
  readonly amountCents: number;
  readonly status?: Exclude<SubStatus, 'canceled'>;
  readonly startedAt?: Date;
  readonly renewsAt?: Date | null;
}

/** Records a subscription. Until a payment provider is connected, this is how plans are entered (CLI and tests). */
export async function createSubscription(deps: AdminDeps, input: NewSubscription): Promise<{ id: string }> {
  if (!UUID_RE.test(input.subscriberId)) throw notFound('No such subscriber.');
  if (!Number.isInteger(input.amountCents) || input.amountCents < 0) throw validation('The amount must be a whole number of cents.', { amountCents: 'Use a whole number, 0 or more.' });
  if (input.subscriberType === 'school') {
    const school = await deps.db.first<{ id: string }>('SELECT id FROM schools WHERE id = $1', [input.subscriberId]);
    if (!school) throw notFound('No such school.');
  }
  const now = deps.now();
  const renews = input.renewsAt === undefined ? new Date(now.getTime() + 30 * 86_400_000) : input.renewsAt;
  try {
    const row = await deps.db.first<{ id: string }>(
      `INSERT INTO subscriptions (subscriber_type, subscriber_id, plan, seats, amount_cents, status, started_at, renews_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [input.subscriberType, input.subscriberId, input.plan, input.seats ?? 1, input.amountCents, input.status ?? 'active', input.startedAt ?? now, renews],
    );
    if (!row) throw new Error('insert failed');
    return row;
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('That subscriber already has a live subscription.');
    throw error;
  }
}

/** Ends a subscription (it stays in the history and in past months' revenue). */
export async function cancelSubscription(deps: AdminDeps, id: string): Promise<void> {
  if (!UUID_RE.test(id)) throw notFound('No such subscription.');
  const row = await deps.db.first<{ id: string }>(`UPDATE subscriptions SET status = 'canceled', canceled_at = $2, renews_at = NULL WHERE id = $1 AND status <> 'canceled' RETURNING id`, [id, deps.now()]);
  if (!row) throw notFound('No live subscription with that id.');
}

/** A plan an operator entered that is running now, or null. */
export async function manualPlan(deps: AdminDeps, type: 'school' | 'student', id: string): Promise<{ seats: number; until: Date | null } | null> {
  const row = await deps.db.first<{ seats: number; renews_at: Date | null }>(
    `SELECT seats, renews_at FROM subscriptions
      WHERE subscriber_type = $1 AND subscriber_id = $2 AND source = 'manual' AND status IN ('active', 'trialing') AND (renews_at IS NULL OR renews_at > $3)`,
    [type, id, deps.now()],
  );
  return row ? { seats: row.seats, until: row.renews_at } : null;
}

export interface OnlinePlan {
  readonly type: 'school' | 'student';
  readonly id: string;
  /** What is running now, or null when nothing paid is. */
  readonly now: { readonly seats: number; readonly amountCents: number; readonly until: Date } | null;
}

/** Makes the subscription record (and so the revenue pages) match what was bought online. Safe to repeat. */
export async function recordOnlinePlan(deps: AdminDeps, { type, id, now }: OnlinePlan): Promise<void> {
  const at = deps.now();
  if (!now) {
    await deps.db.query(
      `UPDATE subscriptions SET status = 'canceled', canceled_at = $3, renews_at = NULL WHERE subscriber_type = $1 AND subscriber_id = $2 AND source = 'online' AND status <> 'canceled'`,
      [type, id, at],
    );
    return;
  }
  // A plan an operator entered but that has run out makes way for the paid one.
  await deps.db.query(
    `UPDATE subscriptions SET status = 'canceled', canceled_at = $3, renews_at = NULL
      WHERE subscriber_type = $1 AND subscriber_id = $2 AND source = 'manual' AND status <> 'canceled' AND (status = 'past_due' OR renews_at <= $3)`,
    [type, id, at],
  );
  await deps.db.query(
    `INSERT INTO subscriptions (subscriber_type, subscriber_id, plan, seats, amount_cents, status, started_at, renews_at, source)
     VALUES ($1, $2, $3, $4, $5, 'active', $6, $7, 'online')
     ON CONFLICT (subscriber_type, subscriber_id) WHERE status <> 'canceled'
     DO UPDATE SET seats = EXCLUDED.seats, amount_cents = EXCLUDED.amount_cents, status = 'active', renews_at = EXCLUDED.renews_at WHERE subscriptions.source = 'online'`,
    [type, id, type === 'school' ? 'school' : 'pro', now.seats, now.amountCents, at, now.until],
  );
  if (type === 'school') await deps.db.query(`UPDATE schools SET plan = CASE plan WHEN 'free' THEN 'school' ELSE plan END, seats = $2, status = CASE status WHEN 'trial' THEN 'active' ELSE status END WHERE id = $1`, [id, now.seats]);
}
