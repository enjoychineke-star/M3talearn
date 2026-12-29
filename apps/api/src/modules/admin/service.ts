import { UUID_RE } from '../../platform/crypto.js';
import type { Db } from '../../platform/db.js';
import { notFound, validation } from '../../platform/errors.js';
import type { Principal } from '../../platform/principal.js';
import { publishAnnouncement, listAnnouncements, withdrawAnnouncement, noticesFor } from './announcements.js';
import { cancelSubscription, createSubscription, listSubscriptions, manualPlan, recordOnlinePlan, type OnlinePlan } from './billing.js';
import { listStudents, listTeachers } from './people.js';
import { buildReport, rangeLabel } from './reports.js';
import { mrrCents, revenue } from './revenue.js';
import { assignMember, createSchool, findSchool, listSchools, membership, schoolOptions, updateSchool } from './schools.js';
import type { AnnouncementInput, InviteInput, ListQuery, ReportRange, ReportType, SchoolInput } from './schemas.js';
import { audit, DAY_MS, type AdminDeps } from './shared.js';

/** The admin dashboard's behaviour. Routes call these; each one assumes the caller is already known to be an admin. */
export class AdminService {
  constructor(readonly deps: AdminDeps) {}

  async overview() {
    const now = this.deps.now();
    const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
    const [schools, teachers, students, mrr] = await Promise.all([
      this.deps.db.first<{ total: number; active: number }>(`SELECT count(*) AS total, count(*) FILTER (WHERE status = 'active') AS active FROM schools`),
      this.deps.auth.counts('teacher', weekAgo),
      this.deps.auth.counts('student', weekAgo),
      mrrCents(this.deps),
    ]);
    return {
      currency: this.deps.config.billingCurrency,
      schools: { total: schools?.total ?? 0, active: schools?.active ?? 0 },
      teachers: { total: teachers.total, active: teachers.active },
      students: { total: students.total, activeThisWeek: students.activeSince },
      mrrCents: mrr,
    };
  }

  schools(q: ListQuery) { return listSchools(this.deps, q); }
  teachers(q: ListQuery) { return listTeachers(this.deps, q); }
  students(q: ListQuery) { return listStudents(this.deps, q); }
  subscriptions(q: ListQuery) { return listSubscriptions(this.deps, q); }
  schoolOptions() { return schoolOptions(this.deps); }
  revenue() { return revenue(this.deps); }

  /** Suspends or re-activates a school, teacher or student. Retrying is safe: the same request gives the same result. */
  async setStatus(actor: Principal, kind: 'schools' | 'teachers' | 'students', id: string, status: 'active' | 'suspended'): Promise<{ id: string; status: 'active' | 'suspended' }> {
    const verb = status === 'suspended' ? 'Suspended' : 'Re-activated';
    if (kind === 'schools') {
      if (!UUID_RE.test(id)) throw notFound('That no longer exists.');
      return this.deps.db.tx(async (tx) => {
        const row = await tx.first<{ id: string; name: string; status: 'active' | 'suspended' }>(
          // Re-activating a school puts it back to active; a trial school that was suspended is not restored to trial.
          'UPDATE schools SET status = $2 WHERE id = $1 RETURNING id, name, status',
          [id, status],
        );
        if (!row) throw notFound('That no longer exists.');
        await audit(tx, actor, `${verb} school ${row.name}`);
        return { id: row.id, status: row.status };
      });
    }
    const role = kind === 'teachers' ? 'teacher' : 'student';
    const changed = await this.deps.auth.setStatus(id, role, status);
    if (!changed) throw notFound('That no longer exists.');
    await audit(this.deps.db, actor, `${verb} ${role} ${changed.name}`);
    return { id: changed.id, status: changed.status };
  }

  async addSchool(actor: Principal, input: SchoolInput): Promise<{ id: string; name: string }> {
    return this.deps.db.tx(async (tx) => {
      const school = await createSchool({ ...this.deps, db: tx }, input);
      await audit(tx, actor, `Added school ${school.name}`);
      return school;
    });
  }

  async editSchool(actor: Principal, id: string, input: SchoolInput): Promise<{ id: string; name: string }> {
    return this.deps.db.tx(async (tx) => {
      const school = await updateSchool(tx, id, input);
      await audit(tx, actor, `Edited school ${school.name}`);
      return school;
    });
  }

  /** Makes a teacher account. The teacher chooses the password from an e-mailed link, so no admin ever knows it. */
  async inviteTeacher(actor: Principal, input: InviteInput): Promise<{ id: string; name: string }> {
    const school = input.schoolId ? await findSchool(this.deps, input.schoolId) : null;
    if (input.schoolId && !school) throw validation('Choose a school.', { schoolId: 'That school no longer exists.' });
    const teacher = await this.deps.auth.inviteTeacher({ name: input.name, email: input.email });
    if (school) await assignMember(this.deps, { userId: teacher.id, role: 'teacher', schoolId: school.id });
    await audit(this.deps.db, actor, `Invited teacher ${teacher.name}${school ? ` to ${school.name}` : ''}`);
    return { id: teacher.id, name: teacher.name };
  }

  /** Puts someone in a school, or takes them out of theirs (null). Their classes and results do not change. */
  async movePerson(actor: Principal, kind: 'teachers' | 'students', id: string, schoolId: string | null): Promise<{ ok: true }> {
    const role = kind === 'teachers' ? 'teacher' : 'student';
    const person = (await this.deps.auth.directory({ role, ids: [id], sort: 'name', dir: 'asc', limit: 1, offset: 0 })).rows[0];
    if (!person) throw notFound('That person no longer exists.');
    return this.deps.db.tx(async (tx) => {
      const deps = { ...this.deps, db: tx };
      if (schoolId === null) {
        const left = await tx.first('DELETE FROM school_members WHERE user_id = $1 RETURNING user_id', [id]);
        if (left) await audit(tx, actor, `Took ${role} ${person.name} out of their school`);
        return { ok: true };
      }
      await assignMember(deps, { userId: id, role, schoolId });
      await audit(tx, actor, `Moved ${role} ${person.name} to ${(await findSchool(deps, schoolId))?.name ?? 'a school'}`);
      return { ok: true };
    });
  }

  async report(actor: Principal, type: ReportType, range: ReportRange) {
    const out = await buildReport(this.deps, type, range);
    await audit(this.deps.db, actor, `Built the ${out.title.toLowerCase()} report (${rangeLabel(range)})`);
    return out;
  }

  announcements() { return listAnnouncements(this.deps); }
  publish(actor: Principal, input: AnnouncementInput) { return publishAnnouncement(this.deps, actor, input); }
  withdraw(actor: Principal, id: string) { return withdrawAnnouncement(this.deps, actor, id); }
  noticesFor(who: Principal) { return noticesFor(this.deps, who); }

  async auditLog() {
    const rows = await this.deps.db.query<{ id: number; at: Date; actor_name: string; action: string }>('SELECT id, at, actor_name, action FROM audit_log ORDER BY at DESC, id DESC LIMIT 30');
    return { entries: rows.map((r) => ({ id: String(r.id), at: r.at.toISOString(), actor: r.actor_name, action: r.action })) };
  }

  membership(userId: string) { return membership(this.deps.db, userId); }
  manualPlan(type: 'school' | 'student', id: string) { return manualPlan(this.deps, type, id); }
  recordOnlinePlan(db: Db, input: OnlinePlan) { return recordOnlinePlan({ ...this.deps, db }, input); }
  findSchool(nameOrId: string) { return findSchool(this.deps, nameOrId); }
  createSchool(input: Parameters<typeof createSchool>[1]) { return createSchool(this.deps, input); }
  assignMember(input: Parameters<typeof assignMember>[1]) { return assignMember(this.deps, input); }
  createSubscription(input: Parameters<typeof createSubscription>[1]) { return createSubscription(this.deps, input); }
  cancelSubscription(id: string) { return cancelSubscription(this.deps, id); }
}
