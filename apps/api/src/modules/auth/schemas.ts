import { z } from 'zod';
import { LEVELS } from '../../platform/levels.js';
import { normalizeBackupCode } from './totp.js';

const noControlChars = (s: string): boolean => !/[\u0000-\u001f\u007f]/.test(s);

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .email('Enter a valid e-mail address.');

export const nameSchema = z
  .string()
  .trim()
  .min(2, 'Enter your name (at least 2 characters).')
  .max(80, 'That name is too long.')
  .refine(noControlChars, 'Names cannot contain control characters.');

/** The rule for choosing a password. Login does not use this (old passwords must still work). */
export const newPasswordSchema = z.string().min(10, 'Use at least 10 characters.').max(128, 'Use at most 128 characters.');

export const levelSchema = z.enum(LEVELS, { errorMap: () => ({ message: 'Choose your class.' }) });

export const registerBody = z.object({ name: nameSchema, email: emailSchema, password: newPasswordSchema, level: levelSchema.optional() });

export const emailCodeBody = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from the e-mail.') });

export const levelBody = z.object({ level: levelSchema });

export const loginBody = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
  remember: z.boolean().default(false),
});

export const verifyBody = z.object({
  challengeId: z.string().uuid(),
  code: z.string().min(1).max(20),
  kind: z.enum(['totp', 'backup']),
  trustDevice: z.boolean().default(false),
});

export const forgotBody = z.object({ email: emailSchema });

export const resetBody = z.object({ token: z.string().min(20).max(200), password: newPasswordSchema });

export const enableBody = z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.') });

export const disableBody = z.object({ password: z.string().min(1).max(128), code: z.string().min(1).max(20) });

export { normalizeBackupCode };
