import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { WorkerRegistry } from '../../platform/jobs.js';
import type { Logger } from '../../platform/logger.js';
import type { Principal } from '../../platform/principal.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AdminApi } from '../admin/index.js';
import type { AuthApi } from '../auth/index.js';
import type { Notifications } from '../notifications/index.js';
import { Paystack, type PaymentGateway } from './paystack.js';
import { checkoutBody, listQuery, PaymentsService, referenceParams, SETTLE_JOB, type Access } from './service.js';

export type { GatewayPayment, PaymentGateway } from './paystack.js';
export type { Access } from './service.js';

/**
 * Payments module: selling plans through Paystack, the free days, and the answer to "may this person use this?".
 * It owns the orders and the time they bought. The admin module keeps the subscription records that revenue is worked
 * out from; this module keeps them in step through its interface. Card details never come near this server.
 */
export interface PaymentsApi {
  access(who: Pick<Principal, 'userId' | 'role'>): Promise<Access>;
  /** Throws 402 when someone's free days are over and nobody has paid for them. */
  requireAccess(who: Pick<Principal, 'userId' | 'role'>): Promise<void>;
}

export interface PaymentsModule {
  readonly api: PaymentsApi;
  registerRoutes(app: FastifyInstance): void;
  registerWorker(registry: WorkerRegistry): void;
}

const settleJob = z.object({ reference: z.string(), again: z.boolean() });
const idParams = z.object({ id: z.string().min(1).max(64) });

export function createPayments(deps: { db: Db; config: Config; limiter: RateLimiter; guard: Guard; auth: AuthApi; admin: AdminApi; notifications: Notifications; log: Logger; gateway?: PaymentGateway; now?: () => Date }): PaymentsModule {
  const { payments: config, publicUrl } = deps.config;
  const service = new PaymentsService({
    db: deps.db, config, publicUrl, limiter: deps.limiter, auth: deps.auth, admin: deps.admin, notifications: deps.notifications, log: deps.log,
    gateway: config.secretKey ? (deps.gateway ?? new Paystack(config.secretKey)) : null,
    now: deps.now ?? (() => new Date()),
  });
  return {
    api: { access: (who) => service.access(who), requireAccess: (who) => service.requireAccess(who) },
    registerRoutes(app) {
      const buyer = { preHandler: deps.guard('student', 'teacher') };
      const admin = { preHandler: deps.guard('admin') };
      app.get('/api/access', buyer, async (request) => service.access(principalOf(request)));
      app.get('/api/plan', buyer, async (request) => service.plan(principalOf(request)));
      app.post('/api/payments/checkout', buyer, async (request) => service.checkout(principalOf(request), parse(checkoutBody, request.body)));
      app.post('/api/payments/:reference/confirm', async (request) => service.confirm(parse(referenceParams, request.params).reference, request.ip));
      app.get('/api/admin/payments', admin, async (request) => service.list(parse(listQuery, request.query)));
      app.post('/api/admin/payments/:id/check', admin, async (request) => service.recheck(principalOf(request), parse(idParams, request.params).id));

      // The signature covers the exact bytes sent, so this one route reads its body unparsed.
      void app.register(async (raw) => {
        raw.removeAllContentTypeParsers();
        raw.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
        raw.post('/api/payments/paystack', async (request) => {
          await service.webhook(Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0), request.headers['x-paystack-signature']);
          return { received: true };
        });
      });
    },
    registerWorker(registry) {
      registry.handle(SETTLE_JOB, async (payload) => {
        const { reference, again } = settleJob.parse(payload);
        await service.settle(reference, again);
      });
      registry.every('payments.sweep', 2 * 60_000, () => service.sweep());
      registry.every('payments.daily', 60 * 60_000, () => service.daily());
    },
  };
}
