/** What the app needs to know when it runs on this computer. Shared by dev.mjs and account.mjs. */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url));
export const api = join(root, 'apps', 'api');
export const data = join(root, '.pgdata');
export const WEB = 'http://localhost:5173';
export const DB_PORT = 54330;

mkdirSync(data, { recursive: true });
// Encrypts two-factor secrets. Made once per computer; .pgdata is never committed.
const secretFile = join(data, 'dev-secret');
if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString('base64url'), { mode: 0o600 });

export const apiEnv = {
  NODE_ENV: 'development',
  PORT: '3000',
  DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/m3ta`,
  APP_SECRET: readFileSync(secretFile, 'utf8'),
  ALLOWED_ORIGINS: `${WEB},http://localhost:3000`,
  PUBLIC_URL: WEB,
};
