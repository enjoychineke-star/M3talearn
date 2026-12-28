import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import { enqueue, type WorkerRegistry } from '../../platform/jobs.js';
import type { Logger } from '../../platform/logger.js';
import { LogMail, SmtpMail, type MailTransport } from './mail.js';
import {
  PushService,
  registerPushTokenBody,
  removePushTokenBody,
  sendPushBody,
  type PushNotificationResult,
  type PushTokenRecord,
  type RegisterPushTokenBody,
  type SendPushBody,
} from './push.js';
import { templates, type Rendered } from './templates.js';

export { MemoryMail, type MailMessage, type MailTransport } from './mail.js';
export {
  PushService,
  registerPushTokenBody,
  removePushTokenBody,
  sendPushBody,
  type PushNotificationResult,
  type PushTokenRecord,
  type RegisterPushTokenBody,
  type SendPushBody,
} from './push.js';

/**
 * Notifications module: turns "something happened" into an e-mail or mobile push notification, reliably.
 *
 * Callers pass their own transaction, so the e-mail is queued if and only if their change commits. The worker
 * process sends it, retrying with back-off when the mail server is down. No module waits on a mail server.
 * Mobile push tokens for Android (FCM), iOS (APNs), and web are managed here.
 */
export interface Notifications {
  sendPasswordReset(db: Db, to: { email: string; name: string }, resetUrl: string, minutes: number): Promise<void>;
  sendPasswordChanged(db: Db, to: { email: string; name: string }): Promise<void>;
  sendTwoFactorChanged(db: Db, to: { email: string; name: string }, enabled: boolean): Promise<void>;
  registerPushToken(userId: string, input: RegisterPushTokenBody): Promise<PushTokenRecord>;
  removePushToken(userId: string, deviceToken: string): Promise<boolean>;
  listPushTokens(userId: string): Promise<PushTokenRecord[]>;
  dispatchPush(userId: string, input: SendPushBody): Promise<PushNotificationResult>;
}

const EMAIL_JOB = 'email.send';
const emailPayload = z.object({ to: z.string().email().max(254), subject: z.string().min(1).max(200), text: z.string().min(1).max(5000) });

export interface NotificationsModule {
  readonly api: Notifications;
  registerRoutes?(app: FastifyInstance, guardOverride?: Guard): void;
  registerWorker(registry: WorkerRegistry): void;
}

export function createNotifications(deps: {
  config: Config;
  log: Logger;
  db?: Db;
  guard?: Guard;
  mail?: MailTransport;
}): NotificationsModule {
  const transport: MailTransport = deps.mail ?? (deps.config.smtpUrl ? new SmtpMail(deps.config.smtpUrl, deps.config.mailFrom) : new LogMail(deps.log));

  const queue = (db: Db, to: string, rendered: Rendered): Promise<string> => enqueue(db, EMAIL_JOB, { to, ...rendered }, { maxAttempts: 8 });

  let pushService: PushService | null = null;
  if (deps.db) {
    pushService = new PushService({ db: deps.db, log: deps.log });
  }

  const api: Notifications = {
    async sendPasswordReset(db, to, resetUrl, minutes) {
      await queue(db, to.email, templates.passwordReset({ name: to.name, resetUrl, minutes }));
    },
    async sendPasswordChanged(db, to) {
      await queue(db, to.email, templates.passwordChanged({ name: to.name }));
    },
    async sendTwoFactorChanged(db, to, enabled) {
      await queue(db, to.email, templates.twoFactorChanged({ name: to.name, enabled }));
    },
    async registerPushToken(userId, input) {
      if (!pushService) throw new Error('Push service requires database');
      return pushService.registerToken(userId, input);
    },
    async removePushToken(userId, deviceToken) {
      if (!pushService) throw new Error('Push service requires database');
      return pushService.removeToken(userId, deviceToken);
    },
    async listPushTokens(userId) {
      if (!pushService) throw new Error('Push service requires database');
      return pushService.listTokens(userId);
    },
    async dispatchPush(userId, input) {
      if (!pushService) throw new Error('Push service requires database');
      return pushService.dispatchPush(userId, input);
    },
  };

  return {
    api,
    registerRoutes(app: FastifyInstance, guardOverride?: Guard) {
      const activeGuard = guardOverride ?? deps.guard;
      if (!pushService || !activeGuard) return;
      const signedIn = { preHandler: activeGuard('student', 'teacher') };

      // Mobile push notification token registration
      app.post('/api/notifications/push-tokens', signedIn, async (request, reply) => {
        const body = parse(registerPushTokenBody, request.body);
        const token = await pushService!.registerToken(principalOf(request).userId, body);
        return reply.code(201).send(token);
      });

      app.delete('/api/notifications/push-tokens', signedIn, async (request) => {
        const body = parse(removePushTokenBody, request.body);
        const removed = await pushService!.removeToken(principalOf(request).userId, body.deviceToken);
        return { ok: removed };
      });

      app.get('/api/notifications/push-tokens', signedIn, async (request) => {
        const tokens = await pushService!.listTokens(principalOf(request).userId);
        return { devices: tokens, total: tokens.length };
      });

      app.post('/api/notifications/push-test', signedIn, async (request) => {
        const body = parse(sendPushBody, request.body);
        return pushService!.dispatchPush(principalOf(request).userId, body);
      });
    },
    registerWorker(registry) {
      registry.handle(EMAIL_JOB, async (payload) => {
        await transport.send(emailPayload.parse(payload));
      });
    },
  };
}
