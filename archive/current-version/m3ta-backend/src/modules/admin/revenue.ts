import { PLAN_LABEL, type Plan } from './schemas.js';
import { DAY_MS, type AdminDeps } from './shared.js';

export interface Revenue {
  currency: string;
  months: Array<{ month: string; label: string; amountCents: number }>;
  byPlan: Array<{ plan: Plan; label: string; amountCents: number; subscribers: number }>;
  mrrCents: number;
  arrCents: number;
  arpuCents: number;
  growthPct: number;
  churnPct: number;
  pastDueCount: number;
  atRiskCents: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const round1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * The end of each of the last 12 months (UTC), with the current month ending now. Pure, so it is easy to test.
 * Returns oldest first.
 */
export function monthEnds(now: Date): Array<{ month: string; label: string; end: Date }> {
  const out: Array<{ month: string; label: string; end: Date }> = [];
  for (let back = 11; back >= 0; back--) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const next = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    const y = start.getUTCFullYear();
    const m = start.getUTCMonth();
    out.push({
      month: `${y}-${String(m + 1).padStart(2, '0')}`,
      label: `${MONTHS[m] ?? ''} ${String(y).slice(2)}`,
      end: next.getTime() > now.getTime() ? now : next,
    });
  }
  return out;
}

/**
 * Revenue is worked out from the subscription records (there is no payment provider connected yet):
 *   - Each month shows the monthly amount of every subscription that was running at the end of that month
 *     (started before it, not yet ended). Trials and past-due subscriptions are not counted as revenue.
 *   - MRR is the active subscriptions right now, so the last month always equals MRR.
 *   - Churn is subscriptions that ended in the last 30 days as a share of those running 30 days ago.
 */
export async function revenue(deps: AdminDeps): Promise<Revenue> {
  const now = deps.now();
  const ends = monthEnds(now);
  const monthly = await deps.db.query<{ i: number; amount: number }>(
    `SELECT e.i::int AS i, coalesce(sum(s.amount_cents), 0) AS amount
       FROM unnest($1::timestamptz[]) WITH ORDINALITY AS e(at, i)
       LEFT JOIN subscriptions s ON s.status IN ('active', 'canceled') AND s.started_at < e.at AND (s.canceled_at IS NULL OR s.canceled_at >= e.at)
      GROUP BY e.i ORDER BY e.i`,
    [ends.map((e) => e.end)],
  );
  const amountAt = new Map(monthly.map((r) => [r.i, r.amount]));
  const months = ends.map((e, index) => ({ month: e.month, label: e.label, amountCents: amountAt.get(index + 1) ?? 0 }));

  const [byPlanRows, past, churn] = await Promise.all([
    deps.db.query<{ plan: Plan; amount: number; n: number }>(`SELECT plan, sum(amount_cents) AS amount, count(*) AS n FROM subscriptions WHERE status = 'active' GROUP BY plan`),
    deps.db.first<{ n: number; amount: number }>(`SELECT count(*) AS n, coalesce(sum(amount_cents), 0) AS amount FROM subscriptions WHERE status = 'past_due'`),
    deps.db.first<{ ended: number; base: number }>(
      `SELECT count(*) FILTER (WHERE status = 'canceled' AND canceled_at >= $1 AND canceled_at <= $2) AS ended,
              count(*) FILTER (WHERE status IN ('active', 'past_due', 'canceled') AND started_at < $1 AND (canceled_at IS NULL OR canceled_at >= $1)) AS base
         FROM subscriptions`,
      [new Date(now.getTime() - 30 * DAY_MS), now],
    ),
  ]);

  const order: Array<Exclude<Plan, 'free'>> = ['campus', 'school', 'pro'];
  const byPlan = order.map((plan) => {
    const row = byPlanRows.find((r) => r.plan === plan);
    return { plan, label: PLAN_LABEL[plan], amountCents: row?.amount ?? 0, subscribers: row?.n ?? 0 };
  });
  const mrr = byPlanRows.reduce((sum, r) => sum + r.amount, 0);
  const activeCount = byPlanRows.reduce((sum, r) => sum + r.n, 0);
  const previous = months[months.length - 2]?.amountCents ?? 0;
  const base = churn?.base ?? 0;
  return {
    currency: deps.config.billingCurrency,
    months,
    byPlan,
    mrrCents: mrr,
    arrCents: mrr * 12,
    arpuCents: activeCount === 0 ? 0 : Math.round(mrr / activeCount),
    growthPct: previous === 0 ? 0 : round1(((mrr - previous) / previous) * 100),
    churnPct: base === 0 ? 0 : Math.min(100, round1(((churn?.ended ?? 0) / base) * 100)),
    pastDueCount: past?.n ?? 0,
    atRiskCents: past?.amount ?? 0,
  };
}

export async function mrrCents(deps: AdminDeps): Promise<number> {
  return (await deps.db.first<{ amount: number }>(`SELECT coalesce(sum(amount_cents), 0) AS amount FROM subscriptions WHERE status = 'active'`))?.amount ?? 0;
}
