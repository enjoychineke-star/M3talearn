import type { FastifyInstance } from 'fastify';
import type { Config } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { AuthApi } from '../auth/index.js';
import type { ClassesApi } from '../classes/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import { announcementBody, idParams, inviteBody, listQuery, moveBody, personParams, reportParams, reportQuery, schoolBody, statusBody, statusParams } from './schemas.js';
import { AdminService } from './service.js';
import { audit } from './shared.js';

/**
 * Admin module: schools, who belongs to them, subscriptions and revenue, reports, announcements and the audit
 * trail. It owns those tables. People, classes and quiz results come from the auth, classes and quizzes modules
 * through their public interfaces.
 */
export interface AdminApi {
  /** The school someone belongs to, and their place among its students in the order they joined (0 for a teacher). */
  membership: AdminService['membership'];
  /** A plan entered by hand (not bought online) that is running now. */
  manualPlan: AdminService['manualPlan'];
  /** Makes the subscription record match what was bought online. Null ends it. */
  recordOnlinePlan: AdminService['recordOnlinePlan'];
  /** Adds a line to the audit trail, in the caller's transaction. */
  audit(db: Db, actor: { userId: string; name: string }, action: string): Promise<void>;
  /** Operator tools (CLI and tests). Until a payment provider exists, subscriptions are entered here. */
  createSchool: AdminService['createSchool'];
  findSchool: AdminService['findSchool'];
  assignMember: AdminService['assignMember'];
  createSubscription: AdminService['createSubscription'];
  cancelSubscription: AdminService['cancelSubscription'];
}

export interface AdminModule {
  readonly api: AdminApi;
  registerRoutes(app: FastifyInstance): void;
}

export function createAdmin(deps: { db: Db; config: Config; guard: Guard; auth: AuthApi; classes: ClassesApi; quizzes: QuizzesApi; now?: () => Date }): AdminModule {
  const service = new AdminService({ db: deps.db, config: deps.config, auth: deps.auth, classes: deps.classes, quizzes: deps.quizzes, now: deps.now ?? (() => new Date()) });
  return {
    api: {
      membership: (userId) => service.membership(userId),
      manualPlan: (type, id) => service.manualPlan(type, id),
      recordOnlinePlan: (db, input) => service.recordOnlinePlan(db, input),
      audit,
      createSchool: (input) => service.createSchool(input),
      findSchool: (nameOrId) => service.findSchool(nameOrId),
      assignMember: (input) => service.assignMember(input),
      createSubscription: (input) => service.createSubscription(input),
      cancelSubscription: (id) => service.cancelSubscription(id),
    },
    registerRoutes(app) {
      const admin = { preHandler: deps.guard('admin') };
      const signedIn = { preHandler: deps.guard('student', 'teacher') };

      app.get('/api/admin/overview', admin, async () => service.overview());
      app.get('/api/admin/schools', admin, async (request) => service.schools(parse(listQuery, request.query)));
      app.get('/api/admin/teachers', admin, async (request) => service.teachers(parse(listQuery, request.query)));
      app.get('/api/admin/students', admin, async (request) => service.students(parse(listQuery, request.query)));
      app.get('/api/admin/subscriptions', admin, async (request) => service.subscriptions(parse(listQuery, request.query)));
      app.get('/api/admin/school-options', admin, async () => service.schoolOptions());
      app.post('/api/admin/schools', admin, async (request) => service.addSchool(principalOf(request), parse(schoolBody, request.body)));
      app.put('/api/admin/schools/:id', admin, async (request) => service.editSchool(principalOf(request), parse(idParams, request.params).id, parse(schoolBody, request.body)));
      app.post('/api/admin/teachers', admin, async (request) => service.inviteTeacher(principalOf(request), parse(inviteBody, request.body)));
      app.put('/api/admin/:kind/:id/school', admin, async (request) => {
        const params = parse(personParams, request.params);
        return service.movePerson(principalOf(request), params.kind, params.id, parse(moveBody, request.body).schoolId);
      });
      app.post('/api/admin/:kind/:id/status', admin, async (request) => {
        const params = parse(statusParams, request.params);
        return service.setStatus(principalOf(request), params.kind, params.id, parse(statusBody, request.body).status);
      });
      app.get('/api/admin/revenue', admin, async () => service.revenue());
      app.get('/api/admin/reports/:type', admin, async (request) => service.report(principalOf(request), parse(reportParams, request.params).type, parse(reportQuery, request.query).range));
      app.get('/api/admin/announcements', admin, async () => service.announcements());
      app.post('/api/admin/announcements', admin, async (request) => service.publish(principalOf(request), parse(announcementBody, request.body)));
      app.post('/api/admin/announcements/:id/withdraw', admin, async (request) => service.withdraw(principalOf(request), parse(idParams, request.params).id));
      app.get('/api/admin/audit', admin, async () => service.auditLog());

      // What students and teachers see as banners.
      app.get('/api/announcements', signedIn, async (request) => service.noticesFor(principalOf(request)));
    },
  };
}
