import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AuthApi } from '../auth/index.js';
import type { CurriculumApi } from '../curriculum/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import { AssignmentsService, assignBody, dueBody } from './assignments.js';
import { ClassesService, codeBody, createBody, nameBody } from './service.js';

/**
 * Classes module: teachers create classes, students join with a code, teachers see how the class is doing.
 * They can also set a quiz for the class with a due date.
 * It owns only the classes, memberships and what was set. Names come from the auth module and results from the quizzes module,
 * through their public interfaces.
 */
export interface ClassesApi {
  /** Classes run and distinct students taught, per teacher (teachers with no classes are left out). */
  teacherSummaries(teacherIds: readonly string[]): Promise<Map<string, { classes: number; students: number }>>;
}

export interface ClassesModule {
  readonly api: ClassesApi;
  registerRoutes(app: FastifyInstance): void;
}

const idParams = z.object({ id: z.string().min(1).max(64) });
const memberParams = idParams.extend({ studentId: z.string().min(1).max(64) });

export function createClasses(deps: { db: Db; limiter: RateLimiter; guard: Guard; auth: AuthApi; quizzes: QuizzesApi; curriculum: Pick<CurriculumApi, 'list'>; now?: () => Date }): ClassesModule {
  const service = new ClassesService(deps.db, deps.limiter, deps.auth, deps.quizzes, deps.curriculum, deps.now);
  const assignments = new AssignmentsService(deps.db, deps.limiter, deps.auth, deps.quizzes, (teacherId, classId) => service.ownClass(teacherId, classId), deps.now);
  return {
    api: { teacherSummaries: (ids) => service.teacherSummaries(ids) },
    registerRoutes(app) {
      const teacher = { preHandler: deps.guard('teacher') };
      const student = { preHandler: deps.guard('student') };

      app.get('/api/teacher/classes', teacher, async (request) => service.teacherList(principalOf(request).userId));
      app.post('/api/teacher/classes', teacher, async (request) => service.create(principalOf(request).userId, parse(createBody, request.body)));
      app.get('/api/teacher/classes/:id', teacher, async (request) => service.detail(principalOf(request).userId, parse(idParams, request.params).id));
      app.put('/api/teacher/classes/:id', teacher, async (request) => service.rename(principalOf(request).userId, parse(idParams, request.params).id, parse(nameBody, request.body).name));
      app.delete('/api/teacher/classes/:id', teacher, async (request) => service.remove(principalOf(request).userId, parse(idParams, request.params).id));
      app.delete('/api/teacher/classes/:id/students/:studentId', teacher, async (request) => {
        const { id, studentId } = parse(memberParams, request.params);
        return service.removeStudent(principalOf(request).userId, id, studentId);
      });
      app.post('/api/teacher/classes/:id/code', teacher, async (request) => service.regenerateCode(principalOf(request).userId, parse(idParams, request.params).id));

      app.get('/api/teacher/classes/:id/topics', teacher, async (request) => assignments.choices(principalOf(request).userId, parse(idParams, request.params).id));
      app.get('/api/teacher/classes/:id/assignments', teacher, async (request) => assignments.list(principalOf(request).userId, parse(idParams, request.params).id));
      app.post('/api/teacher/classes/:id/assignments', teacher, async (request) => assignments.create(principalOf(request).userId, parse(idParams, request.params).id, parse(assignBody, request.body)));
      app.get('/api/teacher/assignments/:id', teacher, async (request) => assignments.detail(principalOf(request).userId, parse(idParams, request.params).id));
      app.put('/api/teacher/assignments/:id', teacher, async (request) => assignments.moveDueDate(principalOf(request).userId, parse(idParams, request.params).id, parse(dueBody, request.body).dueAt));
      app.delete('/api/teacher/assignments/:id', teacher, async (request) => assignments.remove(principalOf(request).userId, parse(idParams, request.params).id));
      app.get('/api/assignments', student, async (request) => assignments.studentList(principalOf(request).userId));
      app.post('/api/assignments/:id/start', student, async (request) => assignments.start(principalOf(request).userId, parse(idParams, request.params).id));

      app.get('/api/classes', student, async (request) => service.studentList(principalOf(request).userId));
      app.post('/api/classes/preview', student, async (request) => service.preview(principalOf(request).userId, request.ip, parse(codeBody, request.body).code));
      app.post('/api/classes/join', student, async (request) => service.join(principalOf(request).userId, request.ip, parse(codeBody, request.body).code));
      app.delete('/api/classes/:id', student, async (request) => service.leave(principalOf(request).userId, parse(idParams, request.params).id));
    },
  };
}
