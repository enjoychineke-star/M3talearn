import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import type { Level } from '../../platform/levels.js';

/** What other modules (the admin dashboard) may ask about accounts. Never includes e-mail addresses or secrets. */
export type DirectoryRole = 'teacher' | 'student';
export type AccountState = 'active' | 'suspended';
export type DirectorySort = 'name' | 'status' | 'active' | 'joined';

export interface DirectoryQuery {
  readonly role: DirectoryRole;
  /** Case-insensitive part of the name. */
  readonly q?: string;
  /** Also include these ids even when the name does not match (the admin module passes members of matching schools). */
  readonly alsoIds?: readonly string[];
  readonly status?: AccountState;
  /** Only these ids. */
  readonly ids?: readonly string[];
  /** Never these ids. */
  readonly excludeIds?: readonly string[];
  readonly joinedSince?: Date;
  readonly sort: DirectorySort;
  readonly dir: 'asc' | 'desc';
  readonly limit: number;
  readonly offset: number;
}

export interface DirectoryEntry {
  readonly id: string;
  readonly name: string;
  /** The class a student chose, or null. */
  readonly level: Level | null;
  readonly status: AccountState;
  readonly createdAt: Date;
  /** Latest sign-in or request, or null for someone who never signed in. */
  readonly lastActiveAt: Date | null;
}

export interface AccountCounts {
  readonly total: number;
  readonly active: number;
  readonly activeSince: number;
}

const uuids = (ids: readonly string[]): string[] => [...new Set(ids)].filter((id) => z.string().uuid().safeParse(id).success);

/** Escapes % _ \ so user text is matched literally. */
const likePattern = (text: string): string => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const LAST_ACTIVE = `GREATEST(u.last_login_at, (SELECT max(s.last_seen_at) FROM sessions s WHERE s.user_id = u.id))`;

const SORTS: Readonly<Record<DirectorySort, string>> = {
  name: 'lower(u.name)',
  status: 'u.status',
  active: LAST_ACTIVE,
  joined: 'u.created_at',
};

interface Row {
  id: string;
  name: string;
  level: Level | null;
  status: AccountState;
  created_at: Date;
  last_active: Date | null;
}

export async function directory(db: Db, query: DirectoryQuery): Promise<{ rows: DirectoryEntry[]; total: number }> {
  const params: unknown[] = [query.role];
  const where: string[] = ['u.role = $1'];
  const add = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };
  if (query.status) where.push(`u.status = ${add(query.status)}`);
  if (query.ids) where.push(`u.id = ANY(${add(uuids(query.ids))}::uuid[])`);
  if (query.excludeIds && query.excludeIds.length > 0) where.push(`NOT (u.id = ANY(${add(uuids(query.excludeIds))}::uuid[]))`);
  if (query.joinedSince) where.push(`u.created_at >= ${add(query.joinedSince)}`);
  if (query.q) {
    const name = `u.name ILIKE ${add(likePattern(query.q))}`;
    const also = query.alsoIds && query.alsoIds.length > 0 ? ` OR u.id = ANY(${add(uuids(query.alsoIds))}::uuid[])` : '';
    where.push(`(${name}${also})`);
  }
  const clause = where.join(' AND ');
  const dir = query.dir === 'desc' ? 'DESC' : 'ASC';
  const order = `${SORTS[query.sort]} ${dir} NULLS LAST, u.id`;
  const limit = add(Math.max(1, Math.min(5000, Math.floor(query.limit))));
  const offset = add(Math.max(0, Math.floor(query.offset)));
  const [rows, count] = await Promise.all([
    db.query<Row>(
      `SELECT u.id, u.name, u.level, u.status, u.created_at, ${LAST_ACTIVE} AS last_active FROM users u WHERE ${clause} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`,
      params,
    ),
    db.first<{ n: number }>(`SELECT count(*) AS n FROM users u WHERE ${clause}`, params.slice(0, params.length - 2)),
  ]);
  return {
    rows: rows.map((r) => ({ id: r.id, name: r.name, level: r.level, status: r.status, createdAt: r.created_at, lastActiveAt: r.last_active })),
    total: count?.n ?? 0,
  };
}

/** Totals for the admin overview. `activeSince` counts active accounts seen at or after `since`. */
export async function counts(db: Db, role: DirectoryRole, since: Date): Promise<AccountCounts> {
  const row = await db.first<{ total: number; active: number; recent: number }>(
    `SELECT count(*) AS total,
            count(*) FILTER (WHERE u.status = 'active') AS active,
            count(*) FILTER (WHERE u.status = 'active' AND ${LAST_ACTIVE} >= $2) AS recent
       FROM users u WHERE u.role = $1`,
    [role, since],
  );
  return { total: row?.total ?? 0, active: row?.active ?? 0, activeSince: row?.recent ?? 0 };
}

/** Suspends or re-activates a teacher or student. Suspending ends their sessions at once. Admin accounts cannot be changed here. */
export async function setStatus(db: Db, id: string, role: DirectoryRole, status: AccountState): Promise<{ id: string; name: string; status: AccountState } | null> {
  if (uuids([id]).length === 0) return null;
  return db.tx(async (tx) => {
    const row = await tx.first<{ id: string; name: string; status: AccountState }>(
      'UPDATE users SET status = $3 WHERE id = $1 AND role = $2 RETURNING id, name, status',
      [id, role, status],
    );
    if (row && status === 'suspended') await tx.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    return row ?? null;
  });
}
