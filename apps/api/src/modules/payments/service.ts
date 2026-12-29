import { createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { PaymentsConfig } from '../../platform/config.js';
import { safeEqual, UUID_RE } from '../../platform/crypto.js';
import type { Db } from '../../platform/db.js';
import { AppError, conflict, notFound, rateLimited, unauthorized, unavailable, validation } from '../../platform/errors.js';
import { enqueue } from '../../platform/jobs.js';
import type { Logger } from '../../platform/logger.js';
import type { Principal } from '../../platform/principal.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AdminApi } from '../admin/index.js';
import type { AuthApi } from '../auth/index.js';
import type { Notifications } from '../notifications/index.js';
import type { PaymentGateway } from './paystack.js';

export const TRIAL_DAYS = 14;
export const PERIOD_DAYS = 30;
/** Paying again is refused while this much time is still paid for: it is almost always a mistake. */
export const MOST_AHEAD_DAYS = 60;
const REMIND_DAYS = 3;
const GIVE_UP_DAYS = 3;
const MAX_SEATS = 5000;
/** Very small payments are refused by banks. */
const MIN_KOBO = 10_000;
const DAY = 86_400_000;
const PAGE = 20;
export const SETTLE_JOB = 'payments.settle';

type Subscriber = 'school' | 'student';
type OrderStatus = 'pending' | 'paid' | 'expired' | 'refunded' | 'review';

interface OrderRow {
  id: string;
  reference: string;
  payer_id: string;
  subscriber_type: Subscriber;
  subscriber_id: string;
  kind: 'renew' | 'add';
  seats: number;
  days: number;
  amount_kobo: number;
  status: OrderStatus;
  test_mode: boolean;
  checkout_url: string | null;
  channel: string | null;
  created_at: Date;
  paid_at: Date | null;
  starts_at?: Date | null;
  ends_at?: Date | null;
}

/** Whether someone may use what needs a plan, and why. */
export interface Access {
  /** open: nothing is for sale, or this person never pays. plan: paid. school: their school paid. trial: free days. ended: neither. */
  readonly state: 'open' | 'plan' | 'school' | 'trial' | 'ended';
  readonly allowed: boolean;
  /** When it ends, if it does. */
  readonly until: string | null;
  readonly school: string | null;
}

export const checkoutBody = z.object({ kind: z.enum(['renew', 'add']).default('renew'), seats: z.number().int('Use a whole number.').min(1, 'Use 1 or more.').max(MAX_SEATS, `Use ${String(MAX_SEATS)} or fewer.`).default(1) }).strict();
export const referenceParams = z.object({ reference: z.string().regex(/^m3ta-[0-9a-f]{32}$/) });
export const listQuery = z.object({ status: z.enum(['', 'pending', 'paid', 'expired', 'refunded', 'review']).default(''), page: z.coerce.number().int().min(1).max(100_000).default(1) });

export interface PaymentsDeps {
  readonly db: Db;
  readonly config: PaymentsConfig;
  readonly publicUrl: string;
  readonly limiter: RateLimiter;
  readonly gateway: PaymentGateway | null;
  readonly auth: AuthApi;
  readonly admin: Pick<AdminApi, 'membership' | 'manualPlan' | 'recordOnlinePlan' | 'audit' | 'findSchool'>;
  readonly notifications: Notifications;
  readonly log: Logger;
  readonly now: () => Date;
}

const later = (from: Date, days: number): Date => new Date(from.getTime() + days * DAY);
const SYSTEM = { userId: '00000000-0000-0000-0000-000000000000', name: 'Payments' };
const COLUMNS = 'o.id, o.reference, o.payer_id, o.subscriber_type, o.subscriber_id, o.kind, o.seats, o.days, o.amount_kobo, o.status, o.test_mode, o.checkout_url, o.channel, o.created_at, o.paid_at';

export class PaymentsService {
  constructor(private readonly d: PaymentsDeps) {}

  /** Nothing is sold, and so nothing is locked, until there is a payment company to pay through. */
  get enabled(): boolean {
    return this.d.gateway !== null;
  }

  // -- who may use what ---------------------------------------------------------------------------------------------

  async access(who: Pick<Principal, 'userId' | 'role'>): Promise<Access> {
    if (!this.enabled || who.role !== 'student') return { state: 'open', allowed: true, until: null, school: null };
    const now = this.d.now();
    const own = await this.running(this.d.db, 'student', who.userId);
    if (own) return { state: 'plan', allowed: true, until: own.until.toISOString(), school: null };
    const byHand = await this.d.admin.manualPlan('student', who.userId);
    if (byHand) return { state: 'plan', allowed: true, until: byHand.until?.toISOString() ?? null, school: null };

    const member = await this.d.admin.membership(who.userId);
    if (member && member.status !== 'suspended') {
      const paid = await this.running(this.d.db, 'school', member.schoolId);
      const plan = paid ?? (await this.d.admin.manualPlan('school', member.schoolId));
      if (plan && member.place <= plan.seats) return { state: 'school', allowed: true, until: plan.until?.toISOString() ?? null, school: member.school };
      // A school an admin put on trial covers everyone in it, or as many as the admin said.
      if (!plan && member.status === 'trial' && (member.seats === 0 || member.place <= member.seats)) return { state: 'school', allowed: true, until: null, school: member.school };
    }

    const trial = await this.d.db.first<{ started_at: Date }>(
      `INSERT INTO payment_trials (user_id, started_at) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id RETURNING started_at`,
      [who.userId, now],
    );
    const ends = later(trial?.started_at ?? now, TRIAL_DAYS);
    const open = ends > now;
    return { state: open ? 'trial' : 'ended', allowed: open, until: ends.toISOString(), school: null };
  }

  async requireAccess(who: Pick<Principal, 'userId' | 'role'>): Promise<void> {
    if (!(await this.access(who)).allowed) throw new AppError(402, 'plan_required', 'Your free days are over. Get a plan to carry on with this. Everything you made is still here.');
  }

  /** What is paid for at this moment, and until when it runs without a gap. */
  private async running(db: Db, type: Subscriber, id: string): Promise<{ seats: number; amountKobo: number; until: Date } | null> {
    const row = await db.first<{ seats: number | null; amount: number | null; until: Date | null }>(
      `SELECT sum(seats) FILTER (WHERE starts_at <= $3) AS seats, sum(amount_kobo) FILTER (WHERE starts_at <= $3) AS amount, max(ends_at) AS until
         FROM access_periods WHERE subscriber_type = $1 AND subscriber_id = $2 AND NOT revoked AND ends_at > $3`,
      [type, id, this.d.now()],
    );
    return row?.seats && row.until ? { seats: Number(row.seats), amountKobo: Number(row.amount), until: row.until } : null;
  }

  // -- the plan page ------------------------------------------------------------------------------------------------

  async plan(who: Principal) {
    const { config } = this.d;
    const [access, orders, member] = await Promise.all([
      this.access(who),
      this.d.db.query<OrderRow>(`SELECT ${COLUMNS}, p.starts_at, p.ends_at FROM payment_orders o LEFT JOIN access_periods p ON p.order_id = o.id WHERE o.payer_id = $1 AND o.status <> 'expired' ORDER BY o.created_at DESC LIMIT 20`, [who.userId]),
      who.role === 'teacher' ? this.d.admin.membership(who.userId) : null,
    ]);
    const covered = member ? await this.running(this.d.db, 'school', member.schoolId) : null;
    const byHand = member ? await this.d.admin.manualPlan('school', member.schoolId) : null;
    return {
      enabled: this.enabled,
      testMode: config.testMode,
      trialDays: TRIAL_DAYS,
      periodDays: PERIOD_DAYS,
      price: { studentKobo: config.studentKobo, seatKobo: config.seatKobo },
      access,
      school: member ? { name: member.school, students: member.students, seats: covered?.seats ?? byHand?.seats ?? 0, until: (covered?.until ?? byHand?.until)?.toISOString() ?? null, arranged: covered === null && byHand !== null } : null,
      orders: orders.map((o) => this.orderView(o)),
    };
  }

  private orderView(o: OrderRow) {
    return {
      id: o.id, reference: o.reference, kind: o.kind, forSchool: o.subscriber_type === 'school', seats: o.seats, amountKobo: o.amount_kobo, status: o.status, testMode: o.test_mode,
      createdAt: o.created_at.toISOString(), paidAt: o.paid_at?.toISOString() ?? null, startsAt: o.starts_at?.toISOString() ?? null, endsAt: o.ends_at?.toISOString() ?? null,
      // Only a payment still waiting can be carried on with.
      checkoutUrl: o.status === 'pending' ? o.checkout_url : null,
    };
  }

  // -- paying -------------------------------------------------------------------------------------------------------

  async checkout(who: Principal, input: z.infer<typeof checkoutBody>): Promise<{ reference: string; url: string }> {
    const { gateway, config, db } = this.d;
    if (!gateway) throw unavailable('Payments are not switched on yet.');
    const gate = await this.d.limiter.hit(`payments:checkout:${who.userId}`, 15, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);

    const to = await this.buyer(who, input);
    const now = this.d.now();
    const paid = await this.running(db, to.type, to.id);
    if (await this.d.admin.manualPlan(to.type, to.id)) throw conflict('This plan was arranged with us directly, so there is nothing to pay here.');
    if (input.kind === 'add' && !paid) throw conflict('There is no running plan to add students to. Pay for the plan first.');
    if (input.kind === 'renew' && paid && paid.until > later(now, MOST_AHEAD_DAYS)) throw conflict('This is already paid for more than 60 days ahead. You can pay again nearer the time.');

    // Added places end with the rest of the school's plan, so they cost only the days that are left.
    const days = input.kind === 'add' && paid ? Math.ceil((paid.until.getTime() - now.getTime()) / DAY) : PERIOD_DAYS;
    const amount = to.type === 'student' ? config.studentKobo : Math.max(MIN_KOBO, Math.ceil((config.seatKobo * to.seats * days) / PERIOD_DAYS));
    // Pressing the button twice, or coming back, carries on with the same payment instead of making another.
    const open = await db.first<OrderRow>(
      `SELECT ${COLUMNS} FROM payment_orders o WHERE payer_id = $1 AND subscriber_type = $2 AND subscriber_id = $3 AND kind = $4 AND seats = $5 AND amount_kobo = $6 AND test_mode = $7
          AND status = 'pending' AND checkout_url IS NOT NULL AND created_at > $8 ORDER BY created_at DESC LIMIT 1`,
      [who.userId, to.type, to.id, input.kind, to.seats, amount, config.testMode, new Date(now.getTime() - 3_600_000)],
    );
    if (open?.checkout_url && (await this.settle(open.reference)) === 'pending') return { reference: open.reference, url: open.checkout_url };

    const contact = await this.d.auth.contact(who.userId);
    if (!contact) throw notFound('Your account was not found.');
    const reference = `m3ta-${randomBytes(16).toString('hex')}`;
    await db.query(
      `INSERT INTO payment_orders (reference, payer_id, subscriber_type, subscriber_id, kind, seats, amount_kobo, test_mode, created_at, days) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [reference, who.userId, to.type, to.id, input.kind, to.seats, amount, config.testMode, now, days],
    );
    try {
      const { url } = await gateway.start({ reference, email: contact.email, amountKobo: amount, returnUrl: `${this.d.publicUrl}/paid/${reference}` });
      await db.query('UPDATE payment_orders SET checkout_url = $2 WHERE reference = $1', [reference, url]);
      return { reference, url };
    } catch (error) {
      this.d.log.error({ err: error }, 'could not start a payment');
      throw unavailable('We could not reach Paystack. You have not been charged. Try again in a moment.');
    }
  }

  private async buyer(who: Principal, input: z.infer<typeof checkoutBody>): Promise<{ type: Subscriber; id: string; seats: number }> {
    if (who.role === 'student') {
      if (input.kind !== 'renew' || input.seats !== 1) throw validation('A student plan is for one student.');
      return { type: 'student', id: who.userId, seats: 1 };
    }
    const member = await this.d.admin.membership(who.userId);
    if (!member) throw conflict('Your account is not linked to a school yet. Ask an admin to add you to one.');
    if (member.status === 'suspended') throw conflict('This school is suspended. Contact us before paying.');
    return { type: 'school', id: member.schoolId, seats: input.seats };
  }

  /** Public: the page people land on after paying, who may be a parent without an account. Says nothing about whose payment it is. */
  async confirm(reference: string, ip: string): Promise<{ status: 'paid' | 'pending' | 'refunded' | 'review' }> {
    const gate = await this.d.limiter.hit(`payments:confirm:${ip}`, 60, 600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    let status: OrderStatus;
    try {
      status = await this.settle(reference);
    } catch (error) {
      if (error instanceof AppError) throw error;
      this.d.log.warn({ err: error }, 'could not check a payment');
      // The background check will ask again.
      status = 'pending';
    }
    return { status: status === 'expired' ? 'pending' : status };
  }

  /**
   * Asks Paystack about one order and acts on the answer. This is the only way an order becomes paid. Safe to call any
   * number of times, from anywhere, at the same moment.
   */
  async settle(reference: string, again = false): Promise<OrderStatus> {
    const { db, gateway } = this.d;
    const order = await db.first<OrderRow>(`SELECT ${COLUMNS} FROM payment_orders o WHERE reference = $1`, [reference]);
    if (!order) throw notFound('No such payment.');
    if (!gateway || (!again && order.status !== 'pending' && order.status !== 'expired') || order.status === 'refunded') return order.status;
    // A test payment can only be checked with a test key, and the other way round.
    if (order.test_mode !== this.d.config.testMode) return order.status;
    const found = await gateway.look(reference);
    await db.query('UPDATE payment_orders SET checked_at = $2 WHERE id = $1', [order.id, this.d.now()]);
    if (!found || found.reference !== reference) return order.status;
    if (found.status === 'reversed' && order.status === 'paid') return this.revoke(order);
    if (found.status !== 'success' || order.status === 'paid') return order.status;
    if (found.amountKobo !== order.amount_kobo || found.currency !== 'NGN') {
      await db.query(`UPDATE payment_orders SET status = 'review', channel = $2 WHERE id = $1 AND status <> 'paid'`, [order.id, found.channel]);
      this.d.log.error({ reference }, 'a payment has the wrong amount and needs a person to look at it');
      return 'review';
    }
    return this.fulfil(order, found.channel);
  }

  private async fulfil(order: OrderRow, channel: string | null): Promise<OrderStatus> {
    const now = this.d.now();
    const payer = await this.d.auth.contact(order.payer_id);
    return this.d.db.tx<OrderStatus>(async (tx) => {
      // One payment at a time for each subscriber, so two of them never buy the same days.
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`payments:${order.subscriber_id}`]);
      const first = await tx.first(`UPDATE payment_orders SET status = 'paid', paid_at = $2, channel = $3 WHERE id = $1 AND status IN ('pending', 'expired', 'review') RETURNING id`, [order.id, now, channel]);
      if (!first) return 'paid';
      const until = (await this.running(tx, order.subscriber_type, order.subscriber_id))?.until;
      const starts = order.kind === 'renew' ? (until ?? now) : now;
      const ends = order.kind === 'add' && until ? until : later(starts, order.days);
      await tx.query(
        'INSERT INTO access_periods (order_id, subscriber_type, subscriber_id, seats, amount_kobo, starts_at, ends_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [order.id, order.subscriber_type, order.subscriber_id, order.seats, order.amount_kobo, starts, ends],
      );
      await this.record(tx, order.subscriber_type, order.subscriber_id);
      await this.d.admin.audit(tx, { userId: order.payer_id, name: payer?.name ?? 'Former user' }, `Paid ${naira(order.amount_kobo)} for ${order.subscriber_type === 'school' ? `a school plan, ${String(order.seats)} students` : 'a student plan'}${order.test_mode ? ' (test payment)' : ''}`);
      if (payer) await this.d.notifications.sendPaymentReceived(tx, payer, { amount: naira(order.amount_kobo), reference: order.reference, from: starts, until: ends, students: order.subscriber_type === 'school' ? order.seats : null });
      return 'paid';
    });
  }

  private async revoke(order: OrderRow): Promise<OrderStatus> {
    return this.d.db.tx<OrderStatus>(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`payments:${order.subscriber_id}`]);
      const first = await tx.first(`UPDATE payment_orders SET status = 'refunded' WHERE id = $1 AND status = 'paid' RETURNING id`, [order.id]);
      if (!first) return 'refunded';
      const gone = await tx.first<{ starts_at: Date; ends_at: Date }>('UPDATE access_periods SET revoked = true WHERE order_id = $1 RETURNING starts_at, ends_at', [order.id]);
      // Months already paid for after this one move forward, so they are not lost and leave no gap.
      if (gone && order.kind === 'renew' && gone.ends_at > this.d.now()) {
        const gap = gone.ends_at.getTime() - Math.max(gone.starts_at.getTime(), this.d.now().getTime());
        await tx.query(
          `UPDATE access_periods SET starts_at = starts_at - make_interval(secs => $4), ends_at = ends_at - make_interval(secs => $4)
            WHERE subscriber_type = $1 AND subscriber_id = $2 AND NOT revoked AND starts_at >= $3`,
          [order.subscriber_type, order.subscriber_id, gone.ends_at, gap / 1000],
        );
      }
      await this.record(tx, order.subscriber_type, order.subscriber_id);
      await this.d.admin.audit(tx, SYSTEM, `Payment of ${naira(order.amount_kobo)} was refunded and its plan ended`);
      return 'refunded';
    });
  }

  /** Brings the admin's subscription record in line with what is running. */
  private async record(db: Db, type: Subscriber, id: string): Promise<void> {
    const now = await this.running(db, type, id);
    await this.d.admin.recordOnlinePlan(db, { type, id, now: now && { seats: now.seats, amountCents: now.amountKobo, until: now.until } });
  }

  // -- messages from Paystack -----------------------------------------------------------------------------------------

  /** The message is only a nudge: whatever it claims, the order is checked with Paystack before anything changes. */
  async webhook(raw: Buffer, signature: unknown): Promise<void> {
    const key = this.d.config.secretKey;
    if (!key) throw notFound();
    const expected = createHmac('sha512', key).update(raw).digest();
    if (typeof signature !== 'string' || !safeEqual(expected, Buffer.from(signature, 'hex'))) throw unauthorized('Bad signature.');
    let message: { event?: unknown; data?: Record<string, unknown> };
    try {
      message = JSON.parse(raw.toString('utf8')) as typeof message;
    } catch {
      throw validation('Not JSON.');
    }
    const data = message?.data ?? {};
    const nested = typeof data['transaction'] === 'object' && data['transaction'] !== null ? (data['transaction'] as Record<string, unknown>)['reference'] : undefined;
    for (const candidate of [data['reference'], data['transaction_reference'], nested]) {
      const known = referenceParams.safeParse({ reference: candidate });
      if (!known.success) continue;
      await enqueue(this.d.db, SETTLE_JOB, { reference: known.data.reference, again: message.event !== 'charge.success' }, { maxAttempts: 8 });
      return;
    }
  }

  // -- admin --------------------------------------------------------------------------------------------------------

  async list({ status, page }: z.infer<typeof listQuery>) {
    const total = (await this.d.db.first<{ n: number }>(`SELECT count(*) AS n FROM payment_orders WHERE $1 = '' OR status = $1`, [status]))?.n ?? 0;
    const at = Math.min(page, Math.max(1, Math.ceil(total / PAGE)));
    const rows = await this.d.db.query<OrderRow>(
      `SELECT ${COLUMNS}, p.starts_at, p.ends_at FROM payment_orders o LEFT JOIN access_periods p ON p.order_id = o.id WHERE $1 = '' OR o.status = $1 ORDER BY o.created_at DESC, o.id LIMIT $2 OFFSET $3`,
      [status, PAGE, (at - 1) * PAGE],
    );
    const names = await this.d.auth.userNames(rows.map((r) => r.payer_id));
    const schools = new Map<string, string>();
    for (const id of new Set(rows.filter((r) => r.subscriber_type === 'school').map((r) => r.subscriber_id))) schools.set(id, (await this.d.admin.findSchool(id))?.name ?? 'Deleted school');
    return {
      enabled: this.enabled, testMode: this.d.config.testMode, total, page: at, pageSize: PAGE,
      items: rows.map((r) => ({ ...this.orderView(r), checkoutUrl: null, payer: names.get(r.payer_id) ?? 'Former user', school: r.subscriber_type === 'school' ? (schools.get(r.subscriber_id) ?? null) : null, channel: r.channel })),
    };
  }

  async recheck(actor: Principal, id: string): Promise<{ status: OrderStatus }> {
    if (!this.enabled) throw unavailable('Payments are not switched on yet.');
    const order = UUID_RE.test(id) ? await this.d.db.first<{ reference: string; status: OrderStatus }>('SELECT reference, status FROM payment_orders WHERE id = $1', [id]) : undefined;
    if (!order) throw notFound('No such payment.');
    let status: OrderStatus;
    try {
      status = await this.settle(order.reference, true);
    } catch (error) {
      this.d.log.warn({ err: error }, 'could not check a payment');
      throw unavailable('We could not reach Paystack. Try again in a moment.');
    }
    await this.d.admin.audit(this.d.db, actor, `Checked payment ${order.reference} with Paystack: ${status}`);
    return { status };
  }

  // -- background work ----------------------------------------------------------------------------------------------

  /** Finds payments whose page was closed and whose message never came. Asks less often as an order gets older. */
  async sweep(): Promise<void> {
    if (!this.enabled) return;
    const now = this.d.now();
    const waiting = await this.d.db.query<{ reference: string }>(
      `SELECT reference FROM payment_orders WHERE status = 'pending' AND test_mode = $2 AND created_at < $1::timestamptz - interval '2 minutes'
          AND (checked_at IS NULL OR checked_at < $1::timestamptz - greatest(interval '4 minutes', ($1::timestamptz - created_at) / 6)) ORDER BY checked_at NULLS FIRST LIMIT 40`,
      [now, this.d.config.testMode],
    );
    for (const { reference } of waiting) {
      try {
        await this.settle(reference);
      } catch (error) {
        this.d.log.warn({ err: error }, 'could not check a payment, will try again');
        return; // Paystack is down: no use asking about the rest now.
      }
    }
    await this.d.db.query(`UPDATE payment_orders SET status = 'expired' WHERE status = 'pending' AND created_at < $1 AND checked_at > created_at + interval '2 days'`, [later(now, -GIVE_UP_DAYS)]);
  }

  /** Updates the subscription records where paid time began or ran out, and writes to people whose time is nearly up. */
  async daily(): Promise<void> {
    const now = this.d.now();
    const changed = await this.d.db.query<{ subscriber_type: Subscriber; subscriber_id: string }>(
      'SELECT DISTINCT subscriber_type, subscriber_id FROM access_periods WHERE (ends_at BETWEEN $1 AND $2) OR (starts_at BETWEEN $1 AND $2)',
      [later(now, -7), now],
    );
    for (const { subscriber_type, subscriber_id } of changed) await this.d.db.tx((tx) => this.record(tx, subscriber_type, subscriber_id));

    const ending = await this.d.db.query<{ order_id: string; payer_id: string; ends_at: Date }>(
      `SELECT p.order_id, o.payer_id, p.ends_at FROM access_periods p JOIN payment_orders o ON o.id = p.order_id
        WHERE NOT p.revoked AND NOT p.reminded AND p.ends_at > $1 AND p.ends_at <= $2
          AND NOT EXISTS (SELECT 1 FROM access_periods l WHERE l.subscriber_type = p.subscriber_type AND l.subscriber_id = p.subscriber_id AND NOT l.revoked AND l.ends_at > p.ends_at)`,
      [now, later(now, REMIND_DAYS)],
    );
    for (const { order_id, payer_id, ends_at } of ending) {
      const payer = await this.d.auth.contact(payer_id);
      await this.d.db.tx(async (tx) => {
        const first = await tx.first('UPDATE access_periods SET reminded = true WHERE order_id = $1 AND NOT reminded RETURNING order_id', [order_id]);
        if (first && payer) await this.d.notifications.sendPlanEnding(tx, payer, ends_at, `${this.d.publicUrl}/billing`);
      });
    }
  }
}

export const naira = (kobo: number): string => `₦${(kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;
