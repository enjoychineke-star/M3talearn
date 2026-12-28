import nodemailer from 'nodemailer';
import type { Logger } from '../../platform/logger.js';

export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  /** Plain text only: nothing a recipient's mail client could render as markup or script. */
  readonly text: string;
}

export interface MailTransport {
  send(message: MailMessage): Promise<void>;
}

/** Sends through any SMTP server (smtp://user:pass@host:587, or smtps:// for TLS). */
export class SmtpMail implements MailTransport {
  private readonly transport: nodemailer.Transporter;

  constructor(
    url: string,
    private readonly from: string,
  ) {
    this.transport = nodemailer.createTransport(url);
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.from, to: message.to, subject: message.subject, text: message.text });
  }
}

/** Development stand-in: prints the mail to the log, so reset links can be copied from the terminal. */
export class LogMail implements MailTransport {
  constructor(private readonly log: Logger) {}

  async send(message: MailMessage): Promise<void> {
    this.log.info({ to: message.to, subject: message.subject, text: message.text }, 'mail (not sent: SMTP_URL is empty)');
  }
}

/** For tests: keeps what would have been sent. */
export class MemoryMail implements MailTransport {
  readonly sent: MailMessage[] = [];

  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
  }
}
