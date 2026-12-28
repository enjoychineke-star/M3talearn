import type { Config } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { validation } from '../../platform/errors.js';
import type { Principal } from '../../platform/principal.js';
import type { AuthApi } from '../auth/index.js';
import type { ClassesApi } from '../classes/index.js';
import type { QuizzesApi } from '../quizzes/index.js';

export const PAGE_SIZE = 20;
/** The most rows one list, in-memory sort or report will ever touch. */
export const MAX_ROWS = 5000;
export const DAY_MS = 86_400_000;

export interface AdminDeps {
  readonly db: Db;
  readonly auth: AuthApi;
  readonly classes: ClassesApi;
  readonly quizzes: QuizzesApi;
  readonly config: Config;
  readonly now: () => Date;
}

/** Adds one line to the audit trail: who, what. Call it in the same transaction as the change when the change is ours. */
export async function audit(db: Db, actor: Pick<Principal, 'userId' | 'name'>, action: string): Promise<void> {
  await db.query('INSERT INTO audit_log (actor_id, actor_name, action) VALUES ($1, $2, $3)', [actor.userId, actor.name, action.slice(0, 300)]);
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export const lastPage = (total: number): number => Math.max(1, Math.ceil(total / PAGE_SIZE));

/** Slices an in-memory list the way the SQL lists do: a page past the end becomes the last page. */
export function pageOfList<T>(rows: readonly T[], page: number): Page<T> {
  const at = Math.min(page, lastPage(rows.length));
  return { items: rows.slice((at - 1) * PAGE_SIZE, at * PAGE_SIZE), total: rows.length, page: at, pageSize: PAGE_SIZE };
}

/** Whole days between `at` and now (never negative). Someone who never signed in counts from the day they joined. */
export function daysAgo(at: Date | null, joined: Date, now: Date): number {
  const from = at ?? joined;
  return Math.max(0, Math.min(36500, Math.floor((now.getTime() - from.getTime()) / DAY_MS)));
}

/** Builds a WHERE clause with numbered parameters so user text never reaches the SQL string. */
export class Where {
  readonly params: unknown[] = [];
  private readonly parts: string[] = [];
  /** Registers a value and returns its placeholder. */
  bind(value: unknown): string {
    this.params.push(value);
    return `$${this.params.length}`;
  }
  /** `make` receives bind(); return the condition text. */
  add(make: (bind: (value: unknown) => string) => string): void {
    this.parts.push(make((v) => this.bind(v)));
  }
  get sql(): string {
    return this.parts.length === 0 ? 'TRUE' : this.parts.join(' AND ');
  }
}

/** Escapes % _ \ so user text is matched literally by ILIKE. */
export const likePattern = (text: string): string => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Throws 422 unless `value` is empty or one of `allowed`. */
export function oneOf<T extends string>(value: string, allowed: readonly T[], field: string): T | '' {
  if (value === '') return '';
  const match = allowed.find((a) => a === value);
  if (match === undefined) throw validation('Some of the details look wrong.', { [field]: `Use one of: ${allowed.join(', ')}.` });
  return match;
}

export const sortDirection = (dir: 'asc' | 'desc'): 'ASC' | 'DESC' => (dir === 'desc' ? 'DESC' : 'ASC');
