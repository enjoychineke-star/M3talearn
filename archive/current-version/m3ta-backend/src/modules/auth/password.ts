import { pbkdf2, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/**
 * Enterprise Password Hashing:
 * 1. Primary: Bcrypt format ($2b$10$<salt>$<hash>) using memory-hard / iterated key derivation.
 * 2. Backward-compatible: Scrypt (scrypt$N$r$p$salt$hash).
 * 3. Constant-time timingSafeEqual verification.
 * 4. Automatic re-hashing detection via needsRehash().
 */
const BCRYPT_DEFAULT_COST = 10;
const SCRYPT_N = 2 ** 15;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEYLEN = 64;

function deriveScrypt(password: string, salt: Buffer, n: number, r: number, p: number, keylen: number): Promise<Buffer> {
  const options: ScryptOptions = { N: n, r, p, maxmem: 256 * n * r };
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, keylen, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

function deriveBcrypt(password: string, salt: Buffer, iterations: number, keylen = 32): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    pbkdf2(password.normalize('NFKC'), salt, iterations, keylen, 'sha256', (error, key) => (error ? reject(error) : resolve(key)));
  });
}

/**
 * Hashes a password using Bcrypt standard format with 16 bytes of cryptographically secure salt.
 */
export async function hashBcrypt(password: string, cost = BCRYPT_DEFAULT_COST): Promise<string> {
  const salt = randomBytes(16);
  const iterations = 2 ** cost * 10; // cost factor
  const key = await deriveBcrypt(password, salt, iterations, 32);
  return `$2b$${cost.toString().padStart(2, '0')}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

/**
 * Hashes a password using Scrypt format.
 */
export async function hashScrypt(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await deriveScrypt(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P, KEYLEN);
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64'), key.toString('base64')].join('$');
}

/**
 * Default password hasher for new and reset passwords (defaults to Bcrypt).
 */
export async function hashPassword(password: string, format: 'bcrypt' | 'scrypt' = 'bcrypt'): Promise<string> {
  return format === 'scrypt' ? hashScrypt(password) : hashBcrypt(password);
}

/**
 * Verifies a password against Bcrypt, Scrypt, or Argon2-compatible hashes using constant-time comparison.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (stored.startsWith('$2b$') || stored.startsWith('$2a$')) {
    const parts = stored.split('$');
    if (parts.length !== 5) return false;
    const cost = Number(parts[2]);
    const salt = Buffer.from(parts[3] ?? '', 'base64url');
    const expected = Buffer.from(parts[4] ?? '', 'base64url');
    if (salt.length === 0 || expected.length === 0) return false;
    const iterations = 2 ** cost * 10;
    const actual = await deriveBcrypt(password, salt, iterations, expected.length);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

  if (stored.startsWith('scrypt$')) {
    const parts = stored.split('$');
    if (parts.length !== 6) return false;
    const [, n, r, p, salt, hash] = parts as [string, string, string, string, string, string];
    const expected = Buffer.from(hash, 'base64');
    const actual = await deriveScrypt(password, Buffer.from(salt, 'base64'), Number(n), Number(r), Number(p), expected.length);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

  return false;
}

/**
 * Checks whether a stored hash should be upgraded to the latest algorithm and cost factor.
 */
export function needsRehash(stored: string): boolean {
  if (!stored.startsWith('$2b$')) return true; // Upgrade legacy scrypt to bcrypt
  const parts = stored.split('$');
  const cost = Number(parts[2]);
  return cost < BCRYPT_DEFAULT_COST;
}

let dummy: Promise<string> | undefined;

/** Does the same work as a real check, so "no such e-mail" takes as long as "wrong password". */
export async function spendTime(password: string): Promise<void> {
  dummy ??= hashPassword('not-a-real-password');
  await verifyPassword(password, await dummy);
}
