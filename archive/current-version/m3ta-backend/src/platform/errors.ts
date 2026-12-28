/**
 * Every failure a client should understand is an AppError. Anything else is a bug and becomes a generic 500
 * (the details go to the log, never to the response).
 */
export type ErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'validation'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'unavailable'
  | 'gone'
  | 'invalid_credentials'
  | 'invalid_code'
  | 'internal';

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly extra: { retryAfterSec?: number; fields?: Record<string, string> };

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    extra: { retryAfterSec?: number; fields?: Record<string, string> } = {},
  ) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const unauthorized = (message = 'Sign in to continue.') => new AppError(401, 'unauthorized', message);
export const forbidden = (message = 'You do not have access to this.') => new AppError(403, 'forbidden', message);
export const notFound = (message = 'Not found.') => new AppError(404, 'not_found', message);
export const conflict = (message: string) => new AppError(409, 'conflict', message);
export const gone = (message: string) => new AppError(410, 'gone', message);
export const validation = (message: string, fields?: Record<string, string>) =>
  new AppError(422, 'validation', message, fields ? { fields } : {});
export const rateLimited = (retryAfterSec: number) =>
  new AppError(429, 'rate_limited', 'Too many attempts. Wait a moment and try again.', { retryAfterSec });

/** A budget (not a burst) ran out, such as the day's allowance of tutor questions. Retrying soon will not help. */
export const quotaExceeded = (message: string, retryAfterSec: number) => new AppError(429, 'quota_exceeded', message, { retryAfterSec });
/** A dependency is down or too busy. Safe to retry shortly. */
export const unavailable = (message: string, retryAfterSec = 30) => new AppError(503, 'unavailable', message, { retryAfterSec });
