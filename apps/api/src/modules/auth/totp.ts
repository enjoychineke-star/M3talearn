import { createHmac, randomBytes, randomInt } from 'node:crypto';

/** RFC 6238 time-based one-time passwords (HMAC-SHA1, 6 digits, 30 second steps), as authenticator apps expect. */
const STEP_SECONDS = 30;
const DIGITS = 6;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function newSecret(): string {
  const bytes = randomBytes(20);
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < bits.length; i += 5) out += B32.charAt(Number.parseInt(bits.slice(i, i + 5), 2));
  return out;
}

function decode(secret: string): Buffer {
  let bits = '';
  for (const ch of secret) {
    const v = B32.indexOf(ch);
    if (v < 0) throw new Error('Bad secret');
    bits += v.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function codeFor(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', decode(secret)).update(counter).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary = ((mac[offset] ?? 0) & 0x7f) * 2 ** 24 + ((mac[offset + 1] ?? 0) << 16) + ((mac[offset + 2] ?? 0) << 8) + (mac[offset + 3] ?? 0);
  return String(binary % 10 ** DIGITS).padStart(DIGITS, '0');
}

export const stepAt = (nowMs: number): number => Math.floor(nowMs / 1000 / STEP_SECONDS);

/**
 * Checks a code against the previous, current and next step (clocks drift) and returns the step it matched, or
 * null. Steps at or before `lastUsedStep` are refused, so a code seen once can never be replayed.
 */
export function verifyCode(secret: string, code: string, nowMs: number, lastUsedStep: number | null): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = stepAt(nowMs);
  for (const step of [current - 1, current, current + 1]) {
    if (lastUsedStep !== null && step <= lastUsedStep) continue;
    if (codeFor(secret, step) === code) return step;
  }
  return null;
}

export function otpauthUrl(secret: string, account: string): string {
  const label = encodeURIComponent(`M3taLearn:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=M3taLearn&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}

const BACKUP_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Ten characters shown as XXXXX-XXXXX. */
export function newBackupCode(): string {
  let out = '';
  for (let i = 0; i < 10; i++) out += BACKUP_ALPHABET.charAt(randomInt(BACKUP_ALPHABET.length));
  return out;
}

export const formatBackupCode = (code: string): string => `${code.slice(0, 5)}-${code.slice(5)}`;
export const normalizeBackupCode = (input: string): string => input.toUpperCase().replace(/[\s-]/g, '');
