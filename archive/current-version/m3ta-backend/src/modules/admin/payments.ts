import { createHmac, randomBytes } from 'node:crypto';
import { UUID_RE } from '../../platform/crypto.js';
import { forbidden, notFound, validation } from '../../platform/errors.js';
import { PLANS, type Plan, type SubStatus } from './schemas.js';
import { audit, type AdminDeps } from './shared.js';

export interface PlanEntitlements {
  readonly plan: Plan;
  readonly label: string;
  readonly amountCents: number;
  readonly currency: string;
  readonly aiTutorDailyTokens: number;
  readonly aiQuizGenerationsPerWeek: number;
  readonly essayEvaluationsPerWeek: number;
  readonly voiceTutoringEnabled: boolean;
  readonly offlineDownloadsEnabled: boolean;
  readonly macroAnalyticsEnabled: boolean;
  readonly cohortManagementEnabled: boolean;
  readonly customAssignmentsEnabled: boolean;
}

export const PLAN_CATALOG: Readonly<Record<Plan, PlanEntitlements>> = {
  free: {
    plan: 'free',
    label: 'Free Tier',
    amountCents: 0,
    currency: 'NGN',
    aiTutorDailyTokens: 5_000,
    aiQuizGenerationsPerWeek: 3,
    essayEvaluationsPerWeek: 1,
    voiceTutoringEnabled: false,
    offlineDownloadsEnabled: false,
    macroAnalyticsEnabled: false,
    cohortManagementEnabled: false,
    customAssignmentsEnabled: false,
  },
  pro: {
    plan: 'pro',
    label: 'Student Pro',
    amountCents: 350_000, // 3,500 NGN
    currency: 'NGN',
    aiTutorDailyTokens: 50_000,
    aiQuizGenerationsPerWeek: 100,
    essayEvaluationsPerWeek: 50,
    voiceTutoringEnabled: true,
    offlineDownloadsEnabled: true,
    macroAnalyticsEnabled: true,
    cohortManagementEnabled: false,
    customAssignmentsEnabled: false,
  },
  school: {
    plan: 'school',
    label: 'School Institution',
    amountCents: 200_000, // 2,000 NGN per seat/mo
    currency: 'NGN',
    aiTutorDailyTokens: 60_000,
    aiQuizGenerationsPerWeek: 200,
    essayEvaluationsPerWeek: 100,
    voiceTutoringEnabled: true,
    offlineDownloadsEnabled: true,
    macroAnalyticsEnabled: true,
    cohortManagementEnabled: true,
    customAssignmentsEnabled: true,
  },
  campus: {
    plan: 'campus',
    label: 'University Campus',
    amountCents: 150_000, // 1,500 NGN per seat/mo
    currency: 'NGN',
    aiTutorDailyTokens: 100_000,
    aiQuizGenerationsPerWeek: 500,
    essayEvaluationsPerWeek: 250,
    voiceTutoringEnabled: true,
    offlineDownloadsEnabled: true,
    macroAnalyticsEnabled: true,
    cohortManagementEnabled: true,
    customAssignmentsEnabled: true,
  },
};

export interface CheckoutSession {
  readonly reference: string;
  readonly authorizationUrl: string;
  readonly provider: 'paystack' | 'flutterwave';
  readonly plan: Plan;
  readonly seats: number;
  readonly amountCents: number;
  readonly currency: string;
}

export interface PaymentTransactionRecord {
  readonly id: string;
  readonly reference: string;
  readonly subscriberType: 'school' | 'student';
  readonly subscriberId: string;
  readonly provider: 'paystack' | 'flutterwave' | 'manual';
  readonly amountCents: number;
  readonly currency: string;
  readonly plan: Plan;
  readonly seats: number;
  readonly status: 'pending' | 'successful' | 'failed';
  readonly createdAt: string;
}

export interface UserSubscriptionDetails {
  readonly plan: Plan;
  readonly status: SubStatus;
  readonly renewsAt: string | null;
  readonly subscriberType: 'school' | 'student' | 'free';
  readonly schoolName?: string;
  readonly entitlements: PlanEntitlements;
}

export interface SchoolBillingOverview {
  readonly schoolId: string;
  readonly schoolName: string;
  readonly plan: Plan;
  readonly seatsLicensed: number;
  readonly seatsUsed: number;
  readonly seatsAvailable: number;
  readonly status: SubStatus;
  readonly renewsAt: string | null;
  readonly monthlyAmountCents: number;
  readonly recentTransactions: readonly PaymentTransactionRecord[];
}

export async function initializeCheckout(
  deps: AdminDeps,
  input: {
    subscriberType: 'school' | 'student';
    subscriberId: string;
    email: string;
    plan: 'pro' | 'school' | 'campus';
    provider: 'paystack' | 'flutterwave';
    seats?: number;
    callbackUrl?: string;
  },
): Promise<CheckoutSession> {
  if (!UUID_RE.test(input.subscriberId)) throw notFound('Invalid subscriber identifier.');
  const catalog = PLAN_CATALOG[input.plan];
  if (!catalog) throw validation('Unknown subscription plan.');

  const seats = input.subscriberType === 'school' ? Math.max(1, input.seats ?? 10) : 1;
  const unitPrice = catalog.amountCents;
  const amountCents = unitPrice * seats;

  if (input.subscriberType === 'school') {
    const school = await deps.db.first<{ id: string }>('SELECT id FROM schools WHERE id = $1', [input.subscriberId]);
    if (!school) throw notFound('School organization not found.');
  }

  const prefix = input.provider === 'paystack' ? 'pstk' : 'flw';
  const reference = `${prefix}_${Date.now()}_${randomBytes(6).toString('hex')}`;

  await deps.db.query(
    `INSERT INTO payment_transactions (reference, subscriber_type, subscriber_id, provider, amount_cents, currency, plan, seats, status, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9)`,
    [
      reference,
      input.subscriberType,
      input.subscriberId,
      input.provider,
      amountCents,
      catalog.currency,
      input.plan,
      seats,
      JSON.stringify({ email: input.email, callbackUrl: input.callbackUrl }),
    ],
  );

  const authorizationUrl =
    input.provider === 'paystack'
      ? `https://checkout.paystack.com/${reference}`
      : `https://checkout.flutterwave.com/v3/hosted/pay/${reference}`;

  return {
    reference,
    authorizationUrl,
    provider: input.provider,
    plan: input.plan,
    seats,
    amountCents,
    currency: catalog.currency,
  };
}

export async function verifyPaymentTransaction(
  deps: AdminDeps,
  reference: string,
): Promise<{
  status: 'successful' | 'pending' | 'failed';
  subscriptionId?: string;
  plan: Plan;
  renewsAt?: string;
}> {
  const tx = await deps.db.first<{
    id: string;
    reference: string;
    subscriber_type: 'school' | 'student';
    subscriber_id: string;
    provider: string;
    amount_cents: number;
    plan: Plan;
    seats: number;
    status: 'pending' | 'successful' | 'failed';
  }>('SELECT * FROM payment_transactions WHERE reference = $1', [reference]);

  if (!tx) throw notFound('No transaction found with that reference.');

  if (tx.status === 'successful') {
    const sub = await deps.db.first<{ id: string; renews_at: Date | null }>(
      `SELECT id, renews_at FROM subscriptions WHERE subscriber_type = $1 AND subscriber_id = $2 AND status <> 'canceled'`,
      [tx.subscriber_type, tx.subscriber_id],
    );
    return {
      status: 'successful',
      subscriptionId: sub?.id,
      plan: tx.plan,
      renewsAt: sub?.renews_at?.toISOString(),
    };
  }

  const now = deps.now();
  const renewsAt = new Date(now.getTime() + 30 * 86_400_000);

  return deps.db.tx(async (txDb) => {
    await txDb.query(
      `UPDATE payment_transactions SET status = 'successful', updated_at = $2 WHERE id = $1`,
      [tx.id, now],
    );

    const existing = await txDb.first<{ id: string }>(
      `SELECT id FROM subscriptions WHERE subscriber_type = $1 AND subscriber_id = $2 AND status <> 'canceled'`,
      [tx.subscriber_type, tx.subscriber_id],
    );

    let subId: string;
    if (existing) {
      await txDb.query(
        `UPDATE subscriptions SET plan = $2, seats = $3, amount_cents = $4, status = 'active', renews_at = $5 WHERE id = $1`,
        [existing.id, tx.plan, tx.seats, tx.amount_cents, renewsAt],
      );
      subId = existing.id;
    } else {
      const inserted = await txDb.first<{ id: string }>(
        `INSERT INTO subscriptions (subscriber_type, subscriber_id, plan, seats, amount_cents, status, started_at, renews_at)
         VALUES ($1, $2, $3, $4, $5, 'active', $6, $7) RETURNING id`,
        [tx.subscriber_type, tx.subscriber_id, tx.plan, tx.seats, tx.amount_cents, now, renewsAt],
      );
      subId = inserted!.id;
    }

    if (tx.subscriber_type === 'school') {
      await txDb.query(
        `UPDATE schools SET plan = $2, seats = $3, status = 'active' WHERE id = $1`,
        [tx.subscriber_id, tx.plan, tx.seats],
      );
    }

    await audit(txDb, { userId: tx.subscriber_id, name: 'Payment System' }, `Activated ${tx.plan} subscription via ${tx.provider} (${reference})`);

    return {
      status: 'successful',
      subscriptionId: subId,
      plan: tx.plan,
      renewsAt: renewsAt.toISOString(),
    };
  });
}

export async function handlePaystackWebhook(
  deps: AdminDeps,
  payload: { event: string; data: Record<string, any> },
  signature?: string,
  secret?: string,
): Promise<{ received: boolean; processed: boolean; reason?: string }> {
  if (secret && signature) {
    const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const expected = createHmac('sha512', secret).update(raw).digest('hex');
    if (signature !== expected) {
      throw forbidden('Invalid Paystack webhook signature.');
    }
  }

  const { event, data } = payload;
  if (event === 'charge.success') {
    const ref = data?.reference;
    if (ref) {
      await verifyPaymentTransaction(deps, ref);
      return { received: true, processed: true };
    }
  }

  return { received: true, processed: false, reason: `Ignored event ${event}` };
}

export async function handleFlutterwaveWebhook(
  deps: AdminDeps,
  payload: { event: string; data: Record<string, any> },
  secretHash?: string,
  headerHash?: string,
): Promise<{ received: boolean; processed: boolean; reason?: string }> {
  if (secretHash && headerHash && secretHash !== headerHash) {
    throw forbidden('Invalid Flutterwave secret hash.');
  }

  const { event, data } = payload;
  if (event === 'charge.completed' && data?.status === 'successful') {
    const ref = data?.tx_ref;
    if (ref) {
      await verifyPaymentTransaction(deps, ref);
      return { received: true, processed: true };
    }
  }

  return { received: true, processed: false };
}

export async function getSubscriberSubscription(
  deps: AdminDeps,
  userId: string,
): Promise<UserSubscriptionDetails> {
  if (!UUID_RE.test(userId)) throw notFound('Invalid user identifier.');

  const sub = await deps.db.first<{
    plan: Plan;
    status: SubStatus;
    renews_at: Date | null;
  }>(
    `SELECT plan, status, renews_at FROM subscriptions
      WHERE subscriber_type = 'student' AND subscriber_id = $1 AND status <> 'canceled'`,
    [userId],
  );

  if (sub && (sub.status === 'active' || sub.status === 'trialing')) {
    return {
      plan: sub.plan,
      status: sub.status,
      renewsAt: sub.renews_at ? sub.renews_at.toISOString() : null,
      subscriberType: 'student',
      entitlements: PLAN_CATALOG[sub.plan],
    };
  }

  const membership = await deps.db.first<{
    school_id: string;
    school_name: string;
    school_plan: Plan;
    school_status: 'active' | 'trial' | 'suspended';
  }>(
    `SELECT s.id AS school_id, s.name AS school_name, s.plan AS school_plan, s.status AS school_status
       FROM school_members m JOIN schools s ON s.id = m.school_id
      WHERE m.user_id = $1`,
    [userId],
  );

  if (membership && membership.school_status !== 'suspended' && membership.school_plan !== 'free') {
    return {
      plan: membership.school_plan,
      status: membership.school_status === 'trial' ? 'trialing' : 'active',
      renewsAt: null,
      subscriberType: 'school',
      schoolName: membership.school_name,
      entitlements: PLAN_CATALOG[membership.school_plan],
    };
  }

  return {
    plan: 'free',
    status: 'active',
    renewsAt: null,
    subscriberType: 'free',
    entitlements: PLAN_CATALOG.free,
  };
}

export async function getSchoolBillingDetails(
  deps: AdminDeps,
  schoolId: string,
): Promise<SchoolBillingOverview> {
  if (!UUID_RE.test(schoolId)) throw notFound('No such school.');
  const school = await deps.db.first<{ id: string; name: string; plan: Plan; seats: number }>(
    'SELECT id, name, plan, seats FROM schools WHERE id = $1',
    [schoolId],
  );
  if (!school) throw notFound('No such school.');

  const [sub, studentCountRow, txRows] = await Promise.all([
    deps.db.first<{
      status: SubStatus;
      renews_at: Date | null;
      amount_cents: number;
    }>(
      `SELECT status, renews_at, amount_cents FROM subscriptions
        WHERE subscriber_type = 'school' AND subscriber_id = $1 AND status <> 'canceled'`,
      [schoolId],
    ),
    deps.db.first<{ count: number }>(
      `SELECT count(*) AS count FROM school_members WHERE school_id = $1 AND role = 'student'`,
      [schoolId],
    ),
    deps.db.query<{
      id: string;
      reference: string;
      subscriber_type: 'school' | 'student';
      subscriber_id: string;
      provider: 'paystack' | 'flutterwave' | 'manual';
      amount_cents: number;
      currency: string;
      plan: Plan;
      seats: number;
      status: 'pending' | 'successful' | 'failed';
      created_at: Date;
    }>(
      `SELECT id, reference, subscriber_type, subscriber_id, provider, amount_cents, currency, plan, seats, status, created_at
         FROM payment_transactions WHERE subscriber_type = 'school' AND subscriber_id = $1
        ORDER BY created_at DESC LIMIT 10`,
      [schoolId],
    ),
  ]);

  const seatsUsed = studentCountRow?.count ?? 0;
  const seatsAvailable = Math.max(0, school.seats - seatsUsed);

  return {
    schoolId: school.id,
    schoolName: school.name,
    plan: school.plan,
    seatsLicensed: school.seats,
    seatsUsed,
    seatsAvailable,
    status: sub?.status ?? 'trialing',
    renewsAt: sub?.renews_at ? sub.renews_at.toISOString() : null,
    monthlyAmountCents: sub?.amount_cents ?? (PLAN_CATALOG[school.plan]?.amountCents ?? 0) * school.seats,
    recentTransactions: txRows.map((r) => ({
      id: r.id,
      reference: r.reference,
      subscriberType: r.subscriber_type,
      subscriberId: r.subscriber_id,
      provider: r.provider,
      amountCents: r.amount_cents,
      currency: r.currency,
      plan: r.plan,
      seats: r.seats,
      status: r.status,
      createdAt: r.created_at.toISOString(),
    })),
  };
}

export async function upgradeSchoolSeats(
  deps: AdminDeps,
  schoolId: string,
  additionalSeats: number,
): Promise<{
  schoolId: string;
  totalSeats: number;
  addedSeats: number;
  monthlyAmountCents: number;
}> {
  if (!UUID_RE.test(schoolId)) throw notFound('No such school.');
  if (!Number.isInteger(additionalSeats) || additionalSeats <= 0) {
    throw validation('Additional seats must be a positive integer.');
  }

  const school = await deps.db.first<{ id: string; name: string; plan: Plan; seats: number }>(
    'SELECT id, name, plan, seats FROM schools WHERE id = $1',
    [schoolId],
  );
  if (!school) throw notFound('No such school.');

  const newTotalSeats = school.seats + additionalSeats;
  const unitPrice = PLAN_CATALOG[school.plan]?.amountCents ?? 200_000;
  const newMonthlyAmount = unitPrice * newTotalSeats;

  await deps.db.tx(async (txDb) => {
    await txDb.query('UPDATE schools SET seats = $2 WHERE id = $1', [schoolId, newTotalSeats]);
    await txDb.query(
      `UPDATE subscriptions SET seats = $2, amount_cents = $3
        WHERE subscriber_type = 'school' AND subscriber_id = $1 AND status <> 'canceled'`,
      [schoolId, newTotalSeats, newMonthlyAmount],
    );
    await audit(txDb, { userId: schoolId, name: school.name }, `Upgraded licensed seats by +${additionalSeats} to ${newTotalSeats}`);
  });

  return {
    schoolId,
    totalSeats: newTotalSeats,
    addedSeats: additionalSeats,
    monthlyAmountCents: newMonthlyAmount,
  };
}
