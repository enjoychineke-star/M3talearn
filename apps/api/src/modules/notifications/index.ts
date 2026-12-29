import { z } from 'zod';
import type { Config } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { enqueue, type WorkerRegistry } from '../../platform/jobs.js';
import type { Logger } from '../../platform/logger.js';
import { LogMail, SmtpMail, type MailTransport } from './mail.js';
import { templates, type Rendered } from './templates.js';

export { MemoryMail, type MailMessage, type MailTransport } from './mail.js';

/**
 * Notifications module: turns "something happened" into an e-mail, reliably.
 *
 * Callers pass their own transaction, so the e-mail is queued if and only if their change commits. The worker
 * process sends it, retrying with back-off when the mail server is down. No module waits on a mail server.
 */
export interface Notifications {
  sendPasswordReset(db: Db, to: { email: string; name: string }, resetUrl: string, minutes: number): Promise<void>;
  /** The code that shows an address belongs to the person signing up. */
  sendEmailCode(db: Db, to: { email: string; name: string }, code: string, minutes: number): Promise<void>;
  sendWelcome(db: Db, to: { email: string; name: string }, link: string): Promise<void>;
  sendSignedIn(db: Db, to: { email: string; name: string }, signIn: { at: Date; device: string; resetLink: string }): Promise<void>;
  /** For an account someone else made: a link to choose the first password. */
  sendInvitation(db: Db, to: { email: string; name: string }, link: string, days: number): Promise<void>;
  sendPasswordChanged(db: Db, to: { email: string; name: string }): Promise<void>;
  sendTwoFactorChanged(db: Db, to: { email: string; name: string }, enabled: boolean): Promise<void>;
  /** `students` is null for a student's own plan. */
  sendPaymentReceived(db: Db, to: { email: string; name: string }, payment: { amount: string; reference: string; from: Date; until: Date; students: number | null }): Promise<void>;
  sendPlanEnding(db: Db, to: { email: string; name: string }, ends: Date, link: string): Promise<void>;
  /** For admins: something in the community may mean a child is in danger. Says nothing about who or what. */
  sendSafetyAlert(db: Db, to: { email: string; name: string }, link: string): Promise<void>;
}

const EMAIL_JOB = 'email.send';
const emailPayload = z.object({ to: z.string().email().max(254), subject: z.string().min(1).max(200), text: z.string().min(1).max(5000) });

export interface NotificationsModule {
  readonly api: Notifications;
  registerWorker(registry: WorkerRegistry): void;
}

export function createNotifications(deps: { config: Config; log: Logger; mail?: MailTransport }): NotificationsModule {
  const transport: MailTransport = deps.mail ?? (deps.config.smtpUrl ? new SmtpMail(deps.config.smtpUrl, deps.config.mailFrom) : new LogMail(deps.log));

  const queue = (db: Db, to: string, rendered: Rendered): Promise<string> => enqueue(db, EMAIL_JOB, { to, ...rendered }, { maxAttempts: 8 });

  const api: Notifications = {
    async sendPasswordReset(db, to, resetUrl, minutes) {
      await queue(db, to.email, templates.passwordReset({ name: to.name, resetUrl, minutes }));
    },
    async sendEmailCode(db, to, code, minutes) {
      await queue(db, to.email, templates.emailCode({ name: to.name, code, minutes }));
    },
    async sendWelcome(db, to, link) {
      await queue(db, to.email, templates.welcome({ name: to.name, link }));
    },
    async sendSignedIn(db, to, signIn) {
      await queue(db, to.email, templates.signedIn({ name: to.name, ...signIn }));
    },
    async sendInvitation(db, to, link, days) {
      await queue(db, to.email, templates.invitation({ name: to.name, link, days }));
    },
    async sendPasswordChanged(db, to) {
      await queue(db, to.email, templates.passwordChanged({ name: to.name }));
    },
    async sendTwoFactorChanged(db, to, enabled) {
      await queue(db, to.email, templates.twoFactorChanged({ name: to.name, enabled }));
    },
    async sendPaymentReceived(db, to, payment) {
      await queue(db, to.email, templates.paymentReceived({ name: to.name, ...payment }));
    },
    async sendPlanEnding(db, to, ends, link) {
      await queue(db, to.email, templates.planEnding({ name: to.name, ends, link }));
    },
    async sendSafetyAlert(db, to, link) {
      await queue(db, to.email, templates.safetyAlert({ name: to.name, link }));
    },
  };

  return {
    api,
    registerWorker(registry) {
      registry.handle(EMAIL_JOB, async (payload) => {
        await transport.send(emailPayload.parse(payload));
      });
    },
  };
}
