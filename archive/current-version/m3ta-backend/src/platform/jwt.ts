import { createHmac, timingSafeEqual } from 'node:crypto';
import { AppError } from './errors.js';

export interface JwtPayload {
  readonly sub: string;
  readonly email: string;
  readonly name: string;
  readonly role: string;
  readonly permissions?: readonly string[];
  readonly iss?: string;
  readonly aud?: string;
  readonly iat?: number;
  readonly exp?: number;
  readonly jti?: string;
  readonly [key: string]: unknown;
}

const base64UrlEncode = (str: string): string => Buffer.from(str, 'utf8').toString('base64url');
const base64UrlDecode = (str: string): string => Buffer.from(str, 'base64url').toString('utf8');

/**
 * Signs a JWT using HMAC-SHA256 (HS256).
 */
export function signJwt(payload: JwtPayload, secret: string, expiresInSec = 900): string {
  const header = { alg: 'HS256', typ: 'JWT' };
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload: JwtPayload = {
    iss: 'm3talearn',
    iat: nowSec,
    exp: nowSec + expiresInSec,
    ...payload,
  };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(fullPayload));
  const data = `${encodedHeader}.${encodedPayload}`;

  const signature = createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${signature}`;
}

/**
 * Verifies and decodes an HS256 JWT using constant-time comparison.
 * Throws AppError 401 on invalid signature or expiration.
 */
export function verifyJwt(token: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): JwtPayload {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new AppError(401, 'unauthorized', 'Malformed token.');
  }

  const [encodedHeader, encodedPayload, signature] = parts as [string, string, string];
  const data = `${encodedHeader}.${encodedPayload}`;

  const expectedSig = createHmac('sha256', secret).update(data).digest('base64url');
  const actualBuffer = Buffer.from(signature, 'utf8');
  const expectedBuffer = Buffer.from(expectedSig, 'utf8');

  if (actualBuffer.length !== expectedBuffer.length || !timingSafeEqual(actualBuffer, expectedBuffer)) {
    throw new AppError(401, 'unauthorized', 'Invalid token signature.');
  }

  let payload: JwtPayload;
  try {
    payload = JSON.parse(base64UrlDecode(encodedPayload));
  } catch {
    throw new AppError(401, 'unauthorized', 'Invalid token payload.');
  }

  if (typeof payload.exp === 'number' && payload.exp <= nowSec) {
    throw new AppError(401, 'unauthorized', 'Token has expired.');
  }

  return payload;
}
