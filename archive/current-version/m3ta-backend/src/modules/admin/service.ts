import { UUID_RE } from '../../platform/crypto.js';
import { notFound } from '../../platform/errors.js';
import type { Principal } from '../../platform/principal.js';
import { publishAnnouncement, listAnnouncements, withdrawAnnouncement, noticesFor } from './announcements.js';
import { cancelSubscription, createSubscription, listSubscriptions } from './billing.js';
import { listStudents, listTeachers } from './people.js';
import { buildReport, rangeLabel } from './reports.js';
import { mrrCents, revenue } from './revenue.js';
import { addSchoolTeacher, assignMember, createSchool, findSchool, getMemberSchool, listSchoolClasses, listSchools, schoolEarlyWarning, schoolOptions, schoolOverview } from './schools.js';
import {
  getSchoolBillingDetails,
  getSubscriberSubscription,
  handleFlutterwaveWebhook,
  handlePaystackWebhook,
  initializeCheckout,
  PLAN_CATALOG,
  upgradeSchoolSeats,
  verifyPaymentTransaction,
} from './payments.js';
import {
  createDepartment,
  createFaculty,
  enrollDepartmentMember,
  getAccreditationReport,
  listDepartments,
  listFaculties,
  type CreateDepartmentBody,
  type CreateFacultyBody,
  type EnrollDepartmentMemberBody,
} from './universities.js';
import type { AnnouncementInput, ListQuery, ReportRange, ReportType } from './schemas.js';
import { audit, DAY_MS, type AdminDeps } from './shared.js';

/** The admin dashboard's behaviour. Routes call these; each one assumes the caller is already known to be an admin. */
export class AdminService {
  readonly deps: AdminDeps;

  constructor(deps: AdminDeps) {
    this.deps = deps;
  }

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

  findSchool(nameOrId: string) { return findSchool(this.deps, nameOrId); }
  createSchool(input: Parameters<typeof createSchool>[1]) { return createSchool(this.deps, input); }
  assignMember(input: Parameters<typeof assignMember>[1]) { return assignMember(this.deps, input); }
  createSubscription(input: Parameters<typeof createSubscription>[1]) { return createSubscription(this.deps, input); }
  cancelSubscription(id: string) { return cancelSubscription(this.deps, id); }
  schoolOverview(schoolId: string) { return schoolOverview(this.deps, schoolId); }
  addSchoolTeacher(schoolId: string, input: Parameters<typeof addSchoolTeacher>[2]) { return addSchoolTeacher(this.deps, schoolId, input); }
  listSchoolClasses(schoolId: string) { return listSchoolClasses(this.deps, schoolId); }
  getMemberSchool(userId: string) { return getMemberSchool(this.deps, userId); }
  schoolEarlyWarning(schoolId: string) { return schoolEarlyWarning(this.deps, schoolId); }

  // Phase 5: Subscriptions & Payment Gateways
  getPlanCatalog() { return PLAN_CATALOG; }
  initializeCheckout(input: Parameters<typeof initializeCheckout>[1]) { return initializeCheckout(this.deps, input); }
  verifyPayment(reference: string) { return verifyPaymentTransaction(this.deps, reference); }
  handlePaystackWebhook(payload: any, signature?: string, secret?: string) { return handlePaystackWebhook(this.deps, payload, signature, secret); }
  handleFlutterwaveWebhook(payload: any, secretHash?: string, headerHash?: string) { return handleFlutterwaveWebhook(this.deps, payload, secretHash, headerHash); }
  getUserSubscription(userId: string) { return getSubscriberSubscription(this.deps, userId); }
  getSchoolBilling(schoolId: string) { return getSchoolBillingDetails(this.deps, schoolId); }
  upgradeSchoolSeats(schoolId: string, additionalSeats: number) { return upgradeSchoolSeats(this.deps, schoolId, additionalSeats); }

  // Phase 6: Universities & Higher-Ed Governance
  createFaculty(schoolId: string, input: CreateFacultyBody) { return createFaculty(this.deps, schoolId, input); }
  listFaculties(schoolId: string) { return listFaculties(this.deps, schoolId); }
  createDepartment(schoolId: string, input: CreateDepartmentBody) { return createDepartment(this.deps, schoolId, input); }
  listDepartments(schoolId: string, facultyId?: string) { return listDepartments(this.deps, schoolId, facultyId); }
  enrollDepartmentMember(schoolId: string, deptId: string, input: EnrollDepartmentMemberBody) {
    return enrollDepartmentMember(this.deps, schoolId, deptId, input);
  }
  getAccreditationReport(schoolId: string) { return getAccreditationReport(this.deps, schoolId); }
}
