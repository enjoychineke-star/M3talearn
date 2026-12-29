import { UUID_RE } from '../../platform/crypto.js';
import type { Db } from '../../platform/db.js';
import type { Level } from '../../platform/levels.js';
import type { Role } from '../../platform/principal.js';

export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  level: Level | null;
  password_hash: string;
  status: 'active' | 'suspended';
  mfa_secret: string | null;
  mfa_enabled: boolean;
  mfa_last_step: number | null;
  created_at: Date;
  last_login_at: Date | null;
  email_verified_at: Date | null;
}

export const userByEmail = (db: Db, email: string) => db.first<UserRow>('SELECT * FROM users WHERE email = $1', [email]);
export const userById = (db: Db, id: string) => db.first<UserRow>('SELECT * FROM users WHERE id = $1', [id]);

export async function insertUser(db: Db, u: { email: string; name: string; role: Role; level: Level | null; passwordHash: string; verified: boolean }): Promise<UserRow> {
  const row = await db.first<UserRow>(
    'INSERT INTO users (email, name, role, password_hash, level, email_verified_at) VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN now() END) RETURNING *',
    [u.email, u.name, u.role, u.passwordHash, u.level, u.verified],
  );
  if (!row) throw new Error('insert failed');
  return row;
}

export const insertSession = (db: Db, userId: string, tokenHash: Buffer, days: number, userAgent: string | null) =>
  db.query(
    `INSERT INTO sessions (user_id, token_hash, expires_at, user_agent) VALUES ($1, $2, now() + make_interval(days => $3), $4)`,
    [userId, tokenHash, days, userAgent],
  );

export interface SessionJoin {
  session_id: string;
  user_id: string;
  name: string;
  role: Role;
  level: Level | null;
  email_verified: boolean;
  last_seen_at: Date;
}

export const sessionByHash = (db: Db, tokenHash: Buffer) =>
  db.first<SessionJoin>(
    `SELECT s.id AS session_id, u.id AS user_id, u.name, u.role, u.level, u.email_verified_at IS NOT NULL AS email_verified, s.last_seen_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND u.status = 'active'`,
    [tokenHash],
  );

export const touchSession = (db: Db, id: string) => db.query(`UPDATE sessions SET last_seen_at = now() WHERE id = $1`, [id]);
export const deleteSessionByHash = (db: Db, tokenHash: Buffer) => db.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
export const deleteSessionsOfUser = (db: Db, userId: string) => db.query('DELETE FROM sessions WHERE user_id = $1', [userId]);

const validIds = (ids: readonly string[]): string[] => [...new Set(ids)].filter((id) => UUID_RE.test(id));

export async function profiles(db: Db, ids: readonly string[]): Promise<Map<string, { name: string; role: Role; level: Level | null }>> {
  const unique = validIds(ids);
  if (unique.length === 0) return new Map();
  const rows = await db.query<{ id: string; name: string; role: Role; level: Level | null }>('SELECT id, name, role, level FROM users WHERE id = ANY($1::uuid[])', [unique]);
  return new Map(rows.map(({ id, ...profile }) => [id, profile]));
}

export async function contact(db: Db, id: string): Promise<{ name: string; email: string } | null> {
  return UUID_RE.test(id) ? ((await db.first<{ name: string; email: string }>('SELECT name, email FROM users WHERE id = $1', [id])) ?? null) : null;
}
