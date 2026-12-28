import type { Principal } from '../../platform/principal.js';
import { UUID_RE } from '../../platform/crypto.js';
import { notFound, validation } from '../../platform/errors.js';
import type { AnnouncementInput } from './schemas.js';
import { audit, type AdminDeps } from './shared.js';

export interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  audience: 'everyone' | 'teachers' | 'students' | 'school';
  audienceLabel: string;
  level: 'info' | 'important';
  status: 'live' | 'withdrawn';
  createdAt: string;
  createdBy: string;
  reach: number;
}

interface Row {
  id: string;
  title: string;
  body: string;
  audience: AnnouncementRow['audience'];
  level: AnnouncementRow['level'];
  status: AnnouncementRow['status'];
  created_at: Date;
  created_by_name: string;
  reach: number;
  school_name: string | null;
}

const SELECT = `SELECT a.id, a.title, a.body, a.audience, a.level, a.status, a.created_at, a.created_by_name, a.reach, s.name AS school_name
                  FROM announcements a LEFT JOIN schools s ON s.id = a.school_id`;

const LABELS = { everyone: 'Everyone', teachers: 'All teachers', students: 'All students' } as const;

const present = (r: Row): AnnouncementRow => ({
  id: r.id,
  title: r.title,
  body: r.body,
  audience: r.audience,
  audienceLabel: r.audience === 'school' ? (r.school_name ?? 'A school') : LABELS[r.audience],
  level: r.level,
  status: r.status,
  createdAt: r.created_at.toISOString(),
  createdBy: r.created_by_name,
  reach: r.reach,
});

export async function listAnnouncements(deps: AdminDeps): Promise<{ announcements: AnnouncementRow[] }> {
  const rows = await deps.db.query<Row>(`${SELECT} ORDER BY a.created_at DESC, a.id LIMIT 200`);
  return { announcements: rows.map(present) };
}

/** How many active people would see it. */
async function reachOf(deps: AdminDeps, audience: AnnouncementInput['audience'], schoolId: string | null): Promise<number> {
  const since = new Date(0);
  if (audience === 'school') {
    return (await deps.db.first<{ n: number }>('SELECT count(*) AS n FROM school_members WHERE school_id = $1', [schoolId]))?.n ?? 0;
  }
  const [teachers, students] = await Promise.all([
    audience === 'students' ? null : deps.auth.counts('teacher', since),
    audience === 'teachers' ? null : deps.auth.counts('student', since),
  ]);
  return (teachers?.active ?? 0) + (students?.active ?? 0);
}

export async function publishAnnouncement(deps: AdminDeps, actor: Principal, input: AnnouncementInput): Promise<AnnouncementRow> {
  let schoolId: string | null = null;
  if (input.audience === 'school') {
    if (!input.schoolId) throw validation('Choose a school.', { schoolId: 'Choose a school.' });
    const school = await deps.db.first<{ id: string }>('SELECT id FROM schools WHERE id = $1', [input.schoolId]);
    if (!school) throw validation('Choose a school.', { schoolId: 'That school no longer exists.' });
    schoolId = school.id;
  }
  const reach = await reachOf(deps, input.audience, schoolId);
  return deps.db.tx(async (tx) => {
    const made = await tx.first<{ id: string }>(
      `INSERT INTO announcements (title, body, audience, school_id, level, created_by, created_by_name, reach)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [input.title, input.body, input.audience, schoolId, input.level, actor.userId, actor.name, reach],
    );
    if (!made) throw new Error('insert failed');
    const row = await tx.first<Row>(`${SELECT} WHERE a.id = $1`, [made.id]);
    if (!row) throw new Error('read failed');
    const out = present(row);
    await audit(tx, actor, `Published announcement “${out.title}” to ${out.audienceLabel}`);
    return out;
  });
}

export async function withdrawAnnouncement(deps: AdminDeps, actor: Principal, id: string): Promise<AnnouncementRow> {
  if (!UUID_RE.test(id)) throw notFound('That announcement no longer exists.');
  return deps.db.tx(async (tx) => {
    const current = await tx.first<Row>(`${SELECT} WHERE a.id = $1 FOR UPDATE OF a`, [id]);
    if (!current) throw notFound('That announcement no longer exists.');
    if (current.status === 'withdrawn') return present(current);
    await tx.query(`UPDATE announcements SET status = 'withdrawn', withdrawn_at = $2 WHERE id = $1`, [id, deps.now()]);
    await audit(tx, actor, `Withdrew announcement “${current.title}”`);
    return present({ ...current, status: 'withdrawn' });
  });
}

/** What a signed-in teacher or student sees: live announcements for everyone, for their role, or for their school. */
export async function noticesFor(deps: AdminDeps, who: Principal): Promise<{ announcements: Array<{ id: string; title: string; body: string; level: 'info' | 'important' }> }> {
  const rows = await deps.db.query<{ id: string; title: string; body: string; level: 'info' | 'important' }>(
    `SELECT a.id, a.title, a.body, a.level FROM announcements a
      WHERE a.status = 'live'
        AND (a.audience = 'everyone'
             OR a.audience = $2
             OR (a.audience = 'school' AND a.school_id IN (SELECT m.school_id FROM school_members m WHERE m.user_id = $1)))
      ORDER BY (a.level = 'important') DESC, a.created_at DESC, a.id LIMIT 5`,
    [who.userId, `${who.role}s`],
  );
  return { announcements: rows };
}
