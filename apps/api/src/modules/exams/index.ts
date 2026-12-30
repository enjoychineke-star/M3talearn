import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { CurriculumApi } from '../curriculum/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import { answerBody, ExamService, startBody, type ExamRecord } from './service.js';

export { gradeOf, isCredit, type Grade } from './grades.js';
export type { ExamRecord, PathScores } from './service.js';

/**
 * Exams module: timed papers. For SS 3, JAMB practice (Use of English and three subjects) and WAEC practice (one subject,
 * with a grade). For JSS 3, the Path Finder, which compares the three streams. No marks are shown until the end. It borrows questions from the quizzes module and does not change a student's quiz averages.
 */
export interface ExamsApi {
  record(userId: string): Promise<ExamRecord>;
}

export interface ExamsModule {
  readonly api: ExamsApi;
  registerRoutes(app: FastifyInstance): void;
}

const params = z.object({ id: z.string().uuid() });

export function createExams(deps: { db: Db; limiter: RateLimiter; guard: Guard; quizzes: QuizzesApi; curriculum: CurriculumApi; now?: () => Date }): ExamsModule {
  const service = new ExamService({ ...deps, now: deps.now ?? (() => new Date()) });
  return {
    api: { record: (userId) => service.record(userId) },
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };
      app.get('/api/exams', student, async (request) => service.overview(principalOf(request).userId, principalOf(request).level));
      app.post('/api/exams', student, async (request) => ({ paper: await service.start(principalOf(request).userId, principalOf(request).level, parse(startBody, request.body)) }));
      app.get('/api/exams/current', student, async (request) => ({ paper: await service.current(principalOf(request).userId) }));
      app.put('/api/exams/:id/answers', student, async (request, reply) => {
        await service.answer(principalOf(request).userId, parse(params, request.params).id, parse(answerBody, request.body));
        return reply.code(204).send();
      });
      app.post('/api/exams/:id/finish', student, async (request) => service.finish(principalOf(request).userId, parse(params, request.params).id));
      app.get('/api/exams/:id', student, async (request) => service.review(principalOf(request).userId, parse(params, request.params).id));
    },
  };
}
