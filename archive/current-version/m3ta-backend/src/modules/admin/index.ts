import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { AuthApi } from '../auth/index.js';
import type { ClassesApi } from '../classes/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import {
  announcementBody,
  checkoutBody,
  idParams,
  listQuery,
  referenceParams,
  reportParams,
  reportQuery,
  statusBody,
  statusParams,
  upgradeSeatsBody,
} from './schemas.js';
import { addTeacherBody } from './schools.js';
import { AdminService } from './service.js';
import {
  createDepartmentBody,
  createFacultyBody,
  enrollDepartmentMemberBody,
} from './universities.js';

export {
  PLAN_CATALOG,
  type PlanEntitlements,
  type CheckoutSession,
  type UserSubscriptionDetails,
  type SchoolBillingOverview,
} from './payments.js';

export {
  type FacultyRecord,
  type DepartmentRecord,
  type DepartmentAccreditationMetric,
  type UniversityAccreditationReport,
} from './universities.js';

const deptParams = z.object({ id: z.string().min(1).max(64), deptId: z.string().min(1).max(64) });
const facultyFilterQuery = z.object({ facultyId: z.string().uuid().optional() });

/**
 * Admin module: schools, who belongs to them, subscriptions and revenue, reports, announcements and the audit
 * trail. It owns those tables. People, classes and quiz results come from the auth, classes and quizzes modules
 * through their public interfaces.
 */
export interface AdminApi {
  /** Operator tools (CLI and tests). Until a payment provider and an onboarding flow exist, schools and plans are entered here. */
  createSchool: AdminService['createSchool'];
  findSchool: AdminService['findSchool'];
  assignMember: AdminService['assignMember'];
  createSubscription: AdminService['createSubscription'];
  cancelSubscription: AdminService['cancelSubscription'];
  schoolEarlyWarning: AdminService['schoolEarlyWarning'];
  getUserSubscription: AdminService['getUserSubscription'];
  getPlanCatalog: AdminService['getPlanCatalog'];
  initializeCheckout: AdminService['initializeCheckout'];
  verifyPayment: AdminService['verifyPayment'];
  getAccreditationReport: AdminService['getAccreditationReport'];
}

export interface AdminModule {
  readonly api: AdminApi;
  registerRoutes(app: FastifyInstance): void;
}

export function createAdmin(deps: { db: Db; config: Config; guard: Guard; auth: AuthApi; classes: ClassesApi; quizzes: QuizzesApi; now?: () => Date }): AdminModule {
  const service = new AdminService({ db: deps.db, config: deps.config, auth: deps.auth, classes: deps.classes, quizzes: deps.quizzes, now: deps.now ?? (() => new Date()) });
  return {
    api: {
      createSchool: (input) => service.createSchool(input),
      findSchool: (nameOrId) => service.findSchool(nameOrId),
      assignMember: (input) => service.assignMember(input),
      createSubscription: (input) => service.createSubscription(input),
      cancelSubscription: (id) => service.cancelSubscription(id),
      schoolEarlyWarning: (schoolId) => service.schoolEarlyWarning(schoolId),
      getUserSubscription: (userId) => service.getUserSubscription(userId),
      getPlanCatalog: () => service.getPlanCatalog(),
      initializeCheckout: (input) => service.initializeCheckout(input),
      verifyPayment: (ref) => service.verifyPayment(ref),
      getAccreditationReport: (schoolId) => service.getAccreditationReport(schoolId),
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

      // Canonical REST /api/notifications
      app.get('/api/notifications', signedIn, async (request) => ({ notifications: await service.noticesFor(principalOf(request)) }));
      app.get('/api/notifications/announcements', signedIn, async (request) => ({ announcements: await service.noticesFor(principalOf(request)) }));
      app.post('/api/notifications/:id/read', signedIn, async (request) => {
        const params = parse(idParams, request.params);
        return { id: params.id, read: true };
      });

      // Canonical REST /api/payments & Subscriptions Engine
      app.get('/api/payments/plans', async () => service.getPlanCatalog());
      app.get('/api/payments/subscriptions', admin, async (request) => service.subscriptions(parse(listQuery, request.query)));
      app.get('/api/payments/revenue', admin, async () => service.revenue());

      app.post('/api/payments/checkout', signedIn, async (request, reply) => {
        const who = principalOf(request);
        const body = parse(checkoutBody, request.body);
        const subscriberId =
          body.plan === 'school' || body.plan === 'campus'
            ? body.schoolId ?? who.userId
            : who.userId;
        const subscriberType = body.plan === 'school' || body.plan === 'campus' ? 'school' : 'student';

        const session = await service.initializeCheckout({
          subscriberType,
          subscriberId,
          email: `${who.userId}@m3talearn.internal`,
          plan: body.plan,
          provider: body.provider,
          seats: body.seats,
          callbackUrl: body.callbackUrl,
        });
        return reply.code(201).send(session);
      });

      app.post('/api/payments/verify/:reference', signedIn, async (request) => {
        const params = parse(referenceParams, request.params);
        return service.verifyPayment(params.reference);
      });

      app.post('/api/payments/webhook/paystack', async (request, reply) => {
        const signature = request.headers['x-paystack-signature'] as string | undefined;
        const result = await service.handlePaystackWebhook(request.body as any, signature);
        return reply.code(200).send(result);
      });

      app.post('/api/payments/webhook/flutterwave', async (request, reply) => {
        const signature = request.headers['verif-hash'] as string | undefined;
        const result = await service.handleFlutterwaveWebhook(request.body as any, undefined, signature);
        return reply.code(200).send(result);
      });

      app.get('/api/subscriptions/me', signedIn, async (request) => {
        const who = principalOf(request);
        return service.getUserSubscription(who.userId);
      });

      app.post('/api/subscriptions/cancel', signedIn, async (request) => {
        const who = principalOf(request);
        const sub = await service.getUserSubscription(who.userId);
        if (sub.subscriberType === 'student') {
          const row = await deps.db.first<{ id: string }>(
            `SELECT id FROM subscriptions WHERE subscriber_type = 'student' AND subscriber_id = $1 AND status <> 'canceled'`,
            [who.userId],
          );
          if (row) await service.cancelSubscription(row.id);
        }
        return { canceled: true };
      });

      // Canonical REST /api/admin
      app.get('/api/admin', admin, async () => service.overview());

      // Phase 2: Schools & Multi-Tenancy Portal
      const schoolStaff = { preHandler: deps.guard('admin', 'teacher') };
      app.get('/api/schools', admin, async (request) => service.schools(parse(listQuery, request.query)));
      app.post('/api/schools', admin, async (request, reply) => reply.code(201).send(await service.createSchool(request.body as any)));
      app.get('/api/schools/me', signedIn, async (request) => service.getMemberSchool(principalOf(request).userId));
      app.get('/api/schools/:id/overview', schoolStaff, async (request) => {
        const params = parse(idParams, request.params);
        return service.schoolOverview(params.id);
      });
      app.post('/api/schools/:id/teachers', schoolStaff, async (request, reply) => {
        const params = parse(idParams, request.params);
        const body = parse(addTeacherBody, request.body);
        return reply.code(201).send(await service.addSchoolTeacher(params.id, body));
      });
      app.get('/api/schools/:id/classes', schoolStaff, async (request) => {
        const params = parse(idParams, request.params);
        return service.listSchoolClasses(params.id);
      });
      app.get('/api/schools/:id/early-warning', schoolStaff, async (request) => {
        const params = parse(idParams, request.params);
        return service.schoolEarlyWarning(params.id);
      });
      app.get('/api/schools/:id/billing', schoolStaff, async (request) => {
        const params = parse(idParams, request.params);
        return service.getSchoolBilling(params.id);
      });
      app.post('/api/schools/:id/seats/upgrade', schoolStaff, async (request) => {
        const params = parse(idParams, request.params);
        const body = parse(upgradeSeatsBody, request.body);
        return service.upgradeSchoolSeats(params.id, body.additionalSeats);
      });

      // Phase 6: Universities & Higher-Ed Governance
      app.get('/api/universities/:id/faculties', schoolStaff, async (request) => {
        const params = parse(idParams, request.params);
        return { faculties: await service.listFaculties(params.id) };
      });
      app.post('/api/universities/:id/faculties', schoolStaff, async (request, reply) => {
        const params = parse(idParams, request.params);
        const body = parse(createFacultyBody, request.body);
        return reply.code(201).send(await service.createFaculty(params.id, body));
      });
      app.get('/api/universities/:id/departments', schoolStaff, async (request) => {
        const params = parse(idParams, request.params);
        const query = parse(facultyFilterQuery, request.query);
        return { departments: await service.listDepartments(params.id, query.facultyId) };
      });
      app.post('/api/universities/:id/departments', schoolStaff, async (request, reply) => {
        const params = parse(idParams, request.params);
        const body = parse(createDepartmentBody, request.body);
        return reply.code(201).send(await service.createDepartment(params.id, body));
      });
      app.post('/api/universities/:id/departments/:deptId/members', schoolStaff, async (request, reply) => {
        const params = parse(deptParams, request.params);
        const body = parse(enrollDepartmentMemberBody, request.body);
        return reply.code(201).send(await service.enrollDepartmentMember(params.id, params.deptId, body));
      });
      app.get('/api/universities/:id/accreditation', schoolStaff, async (request) => {
        const params = parse(idParams, request.params);
        return service.getAccreditationReport(params.id);
      });
    },
  };
}
