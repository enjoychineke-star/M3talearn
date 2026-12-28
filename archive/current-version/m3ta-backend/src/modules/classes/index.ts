import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AuthApi } from '../auth/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import {
  assignmentBody,
  ClassesService,
  codeBody,
  createBody,
  importCsvBody,
  importRosterBody,
  parseRosterCsv,
} from './service.js';
import {
  addCoursewareResource,
  addCoursewareResourceBody,
  createCoursewareRepo,
  createCoursewareRepoBody,
  getCoursewareRepoDetail,
  listCoursewareQuery,
  listCoursewareRepos,
  recordResourceDownload,
  type CoursewareRepoRecord,
  type CoursewareResourceRecord,
} from './courseware.js';

export type { CoursewareRepoRecord, CoursewareResourceRecord };

export {
  assignmentBody,
  codeBody,
  createBody,
  importCsvBody,
  importRosterBody,
  parseRosterCsv,
} from './service.js';

/**
 * Classes module: teachers create classes, students join with a code, teachers see how the class is doing.
 * It owns only the classes and memberships. Names come from the auth module and results from the quizzes module,
 * through their public interfaces.
 */
export interface ClassesApi {
  /** Classes run and distinct students taught, per teacher (teachers with no classes are left out). */
  teacherSummaries(teacherIds: readonly string[]): Promise<Map<string, { classes: number; students: number }>>;
  /** Classes and student counts across a list of teacher IDs. */
  listByTeacherIds(teacherIds: readonly string[]): Promise<Array<{ id: string; teacherId: string; name: string; subject: string; code: string; studentCount: number }>>;
}

export interface ClassesModule {
  readonly api: ClassesApi;
  registerRoutes(app: FastifyInstance): void;
}

const idParams = z.object({ id: z.string().min(1).max(64) });
const resourceIdParams = z.object({ resourceId: z.string().min(1).max(64) });

export function createClasses(deps: { db: Db; limiter: RateLimiter; guard: Guard; auth: AuthApi; quizzes: QuizzesApi; now?: () => Date }): ClassesModule {
  const service = new ClassesService(deps.db, deps.limiter, deps.auth, deps.quizzes, deps.now);
  return {
    api: {
      teacherSummaries: (ids) => service.teacherSummaries(ids),
      listByTeacherIds: (ids) => service.listByTeacherIds(ids),
    },
    registerRoutes(app) {
      const teacher = { preHandler: deps.guard('teacher') };
      const student = { preHandler: deps.guard('student') };

      app.get('/api/teacher/classes', teacher, async (request) => service.teacherList(principalOf(request).userId));
      app.post('/api/teacher/classes', teacher, async (request) => service.create(principalOf(request).userId, parse(createBody, request.body)));
      app.get('/api/teacher/classes/:id', teacher, async (request) => service.detail(principalOf(request).userId, parse(idParams, request.params).id));
      app.post('/api/teacher/classes/:id/code', teacher, async (request) => service.regenerateCode(principalOf(request).userId, parse(idParams, request.params).id));

      app.get('/api/classes', student, async (request) => service.studentList(principalOf(request).userId));
      app.post('/api/classes/preview', student, async (request) => service.preview(principalOf(request).userId, request.ip, parse(codeBody, request.body).code));
      app.post('/api/classes/join', student, async (request) => service.join(principalOf(request).userId, request.ip, parse(codeBody, request.body).code));
      app.delete('/api/classes/:id', student, async (request) => service.leave(principalOf(request).userId, parse(idParams, request.params).id));

      // Canonical REST /api/courses
      app.get('/api/courses', student, async (request) => service.studentList(principalOf(request).userId));
      app.post('/api/courses', teacher, async (request, reply) => reply.code(201).send(await service.create(principalOf(request).userId, parse(createBody, request.body))));
      app.get('/api/courses/:id', teacher, async (request) => service.detail(principalOf(request).userId, parse(idParams, request.params).id));
      app.post('/api/courses/join', student, async (request) => service.join(principalOf(request).userId, request.ip, parse(codeBody, request.body).code));
      app.post('/api/courses/preview', student, async (request) => service.preview(principalOf(request).userId, request.ip, parse(codeBody, request.body).code));

      // Canonical REST /api/teachers
      app.get('/api/teachers/me', teacher, async (request) => ({ teacherId: principalOf(request).userId }));
      app.get('/api/teachers/classes', teacher, async (request) => service.teacherList(principalOf(request).userId));
      app.get('/api/teachers/me/classes', teacher, async (request) => service.teacherList(principalOf(request).userId));

      // Canonical REST /api/students
      app.get('/api/students/me', student, async (request) => ({ studentId: principalOf(request).userId }));
      app.get('/api/students/me/classes', student, async (request) => service.studentList(principalOf(request).userId));
      app.get('/api/students/me/courses', student, async (request) => service.studentList(principalOf(request).userId));
      app.get('/api/students/me/assignments', student, async (request) => service.listStudentAssignments(principalOf(request).userId));

      // Phase 2: Schools & Institutional Cohorts
      // 1. Bulk Student Roster Import (JSON)
      app.post('/api/classes/:id/students/import', teacher, async (request, reply) => {
        const params = parse(idParams, request.params);
        const body = parse(importRosterBody, request.body);
        const result = await service.importRoster(principalOf(request).userId, params.id, body.students);
        return reply.code(201).send(result);
      });

      // 2. Bulk Student Roster Import (CSV)
      app.post('/api/classes/:id/students/import-csv', teacher, async (request, reply) => {
        const params = parse(idParams, request.params);
        const body = parse(importCsvBody, request.body);
        const parsed = parseRosterCsv(body.csv);
        const result = await service.importRoster(principalOf(request).userId, params.id, parsed);
        return reply.code(201).send({ ...result, rowsParsed: parsed.length });
      });

      // 3. Class Assignments
      app.post('/api/classes/:id/assignments', teacher, async (request, reply) => {
        const params = parse(idParams, request.params);
        const body = parse(assignmentBody, request.body);
        const created = await service.createAssignment(principalOf(request).userId, params.id, body);
        return reply.code(201).send(created);
      });

      app.get('/api/classes/:id/assignments', teacher, async (request) => {
        const params = parse(idParams, request.params);
        return service.listClassAssignments(principalOf(request).userId, params.id);
      });

      // Phase 6: Faculty Research & Courseware Repositories
      const signedIn = { preHandler: deps.guard('student', 'teacher', 'admin') };
      const facultyStaff = { preHandler: deps.guard('teacher', 'admin') };

      app.post('/api/courseware', facultyStaff, async (request, reply) => {
        const who = principalOf(request);
        const body = parse(createCoursewareRepoBody, request.body);
        return reply.code(201).send(await createCoursewareRepo(deps.db, who.userId, who.name, body));
      });
      app.get('/api/courseware', signedIn, async (request) => {
        const query = parse(listCoursewareQuery, request.query);
        return { repositories: await listCoursewareRepos(deps.db, query) };
      });
      app.get('/api/courseware/:id', signedIn, async (request) => {
        const params = parse(idParams, request.params);
        return getCoursewareRepoDetail(deps.db, params.id);
      });
      app.post('/api/courseware/:id/resources', facultyStaff, async (request, reply) => {
        const who = principalOf(request);
        const params = parse(idParams, request.params);
        const body = parse(addCoursewareResourceBody, request.body);
        return reply.code(201).send(await addCoursewareResource(deps.db, who.userId, params.id, body));
      });
      app.post('/api/courseware/resources/:resourceId/download', signedIn, async (request) => {
        const params = parse(resourceIdParams, request.params);
        return recordResourceDownload(deps.db, params.resourceId);
      });
    },
  };
}
