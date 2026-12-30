import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { notFound, rateLimited } from '../../platform/errors.js';
import type { Principal } from '../../platform/principal.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AdminApi } from '../admin/index.js';
import type { AuthApi } from '../auth/index.js';
import type { Notifications } from '../notifications/index.js';

export const reportBody = z
  .object({
    answer: z.string().regex(/^\d{1,18}$/, 'Bad answer id.'),
    reason: z.enum(['wrong', 'unsafe', 'other']),
    detail: z.string().trim().max(500).refine((s) => !s.includes('\u0000'), 'That has characters we cannot use.').default(''),
  })
  .strict();
export const reportParams = z.object({ id: z.string().uuid() });

const PER_DAY = 20;

/** Students point out bad answers; admins look at them. Only the reported question and answer are shared, never the whole chat. */
export class TutorReports {
  constructor(private readonly d: { db: Db; limiter: RateLimiter; auth: Pick<AuthApi, 'profiles' | 'adminContacts'>; admin: Pick<AdminApi, 'audit'>; notifications: Pick<Notifications, 'sendSafetyAlert'>; publicUrl: string; now: () => Date }) {}

  async report(userId: string, input: z.infer<typeof reportBody>): Promise<{ ok: true }> {
    const allowed = await this.d.limiter.hit(`tutor:report:${userId}`, PER_DAY, 24 * 60 * 60);
    if (!allowed.allowed) throw rateLimited(allowed.retryAfterSec);
    await this.d.db.tx(async (tx) => {
      const row = await tx.first(
        `INSERT INTO tutor_reports (user_id, message_id, reason, detail, question, answer, created_at)
         SELECT c.user_id, m.id, $3, $4,
                COALESCE((SELECT q.body FROM tutor_messages q WHERE q.conversation_id = m.conversation_id AND q.id < m.id AND q.role = 'student' ORDER BY q.id DESC LIMIT 1), ''), m.body, $5
           FROM tutor_messages m JOIN tutor_conversations c ON c.id = m.conversation_id
          WHERE m.id = $2::bigint AND m.role = 'tutor' AND c.user_id = $1
         ON CONFLICT (user_id, message_id) DO UPDATE SET reason = EXCLUDED.reason, detail = EXCLUDED.detail, created_at = EXCLUDED.created_at, closed_at = NULL
         RETURNING id`,
        [userId, input.answer, input.reason, input.detail, this.d.now()],
      );
      if (!row) throw notFound('That answer is no longer here.');
      // Shares the community's limit, so the admins get at most one alert in 15 minutes.
      if (input.reason === 'unsafe' && (await this.d.limiter.hit('community:alert', 1, 900)).allowed) {
        for (const to of await this.d.auth.adminContacts()) await this.d.notifications.sendSafetyAlert(tx, to, `${this.d.publicUrl}/dashboard?tab=community`);
      }
    });
    return { ok: true };
  }

  async open() {
    const rows = await this.d.db.query<{ id: string; user_id: string; reason: string; detail: string; question: string; answer: string; created_at: Date }>(
      `SELECT id, user_id, reason, detail, question, answer, created_at FROM tutor_reports WHERE closed_at IS NULL ORDER BY (reason = 'unsafe') DESC, created_at LIMIT 100`,
    );
    const people = await this.d.auth.profiles(rows.map((r) => r.user_id));
    return { items: rows.map((r) => ({ id: r.id, reason: r.reason, detail: r.detail, question: r.question, answer: r.answer, student: people.get(r.user_id)?.name ?? 'Former user', level: people.get(r.user_id)?.level ?? null, createdAt: r.created_at.toISOString() })) };
  }

  async close(actor: Principal, id: string): Promise<{ ok: true }> {
    await this.d.db.tx(async (tx) => {
      const row = await tx.first('UPDATE tutor_reports SET closed_at = $2 WHERE id = $1 AND closed_at IS NULL RETURNING id', [id, this.d.now()]);
      if (!row) throw notFound('That report is already closed.');
      await this.d.admin.audit(tx, actor, 'Closed a report about an AI tutor answer');
    });
    return { ok: true };
  }

  async purge(): Promise<void> {
    await this.d.db.query(`DELETE FROM tutor_reports WHERE closed_at < $1::timestamptz - interval '90 days'`, [this.d.now()]);
  }
}
