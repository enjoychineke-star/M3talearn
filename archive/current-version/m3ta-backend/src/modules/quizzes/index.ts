import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { CacheStore } from '../../platform/cache.js';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { WorkerRegistry } from '../../platform/jobs.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import {
  answerBody,
  approveQuestionBody,
  generateQuestionBody,
  QuizService,
  rejectQuestionBody,
  type QuizHistory,
  type StudentPerformance,
} from './service.js';
import { verifyNumericQuestion } from './verifier.js';

export { HISTORY_DAYS } from './service.js';
export type { HistoryAttempt, QuizHistory, StudentPerformance } from './service.js';
export { STARTING_CONFIDENCE, STARTING_SUBJECT_SCORE } from './evaluator.js';
export { verifyNumericQuestion } from './verifier.js';

/**
 * Quizzes module: the question bank, adaptive quizzes, and the evaluator that owns every student's confidence
 * and subject averages. Nothing outside this module can change those numbers; others only read them through
 * this interface.
 */
export interface QuizzesApi {
  /** Average, per-subject scores, trend and last activity for each student (students with no quizzes get nulls). */
  performance(userIds: readonly string[]): Promise<Map<string, StudentPerformance>>;
  /** One student's finished quizzes (last 400 days), current numbers and per-topic accuracy. */
  history(userId: string, now: Date): Promise<QuizHistory>;
  /** The topics a student can be quizzed on. */
  topics(): Promise<ReadonlyArray<{ id: string; name: string; subject: string }>>;
}

export interface QuizzesModule {
  readonly api: QuizzesApi;
  registerRoutes(app: FastifyInstance): void;
  registerWorker(runner: WorkerRegistry): void;
}

const startBody = z.object({ topicId: z.string().min(1).max(60) });
const verifyQuestionBody = z.object({
  prompt: z.string().min(1).max(2000),
  options: z.array(z.string().min(1).max(500)).min(2),
});

export function createQuizzes(deps: { db: Db; limiter: RateLimiter; guard: Guard; cache?: CacheStore }): QuizzesModule {
  const service = new QuizService(deps.db, deps.limiter, deps.cache);
  return {
    api: {
      performance: (ids) => service.performance(ids),
      history: (userId, now) => service.history(userId, now),
      topics: () => service.topics(),
    },
    registerWorker(runner) {
      runner.handle('quiz:evaluate', async (payload, ctx) => {
        await service.processAsyncEvaluation(ctx.db, payload as any);
      });
    },
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };
      app.get('/api/quizzes/topics', student, async (request) => service.overview(principalOf(request).userId));
      app.post('/api/quizzes', student, async (request) => {
        const body = parse(startBody, request.body);
        return service.start(principalOf(request).userId, body.topicId);
      });
      app.post('/api/quizzes/:quizId/answer', student, async (request) => {
        const params = parse(z.object({ quizId: z.string().min(1).max(64) }), request.params);
        const body = parse(answerBody, request.body);
        return service.answer(principalOf(request).userId, params.quizId, body);
      });

      // Canonical REST /api/questions
      app.get('/api/questions', student, async () => ({ topics: await service.topics() }));
      app.post('/api/questions/verify', async (request) => {
        const body = parse(verifyQuestionBody, request.body);
        return verifyNumericQuestion(body.prompt, body.options);
      });

      // Canonical REST /api/attempts
      app.post('/api/attempts', student, async (request) => {
        const body = parse(startBody, request.body);
        return service.start(principalOf(request).userId, body.topicId);
      });
      app.post('/api/attempts/:id/answer', student, async (request) => {
        const params = parse(z.object({ id: z.string().min(1).max(64) }), request.params);
        const body = parse(answerBody, request.body);
        return service.answer(principalOf(request).userId, params.id, body);
      });
      app.post('/api/attempts/:id/complete', student, async (request) => {
        const params = parse(z.object({ id: z.string().min(1).max(64) }), request.params);
        return { attemptId: params.id, status: 'completed' };
      });

      // Phase 3: High-concurrency Async Quiz Evaluation
      app.post('/api/quizzes/:quizId/submit-async', student, async (request, reply) => {
        const params = parse(z.object({ quizId: z.string().min(1).max(64) }), request.params);
        const res = await service.submitAsync(principalOf(request).userId, params.quizId);
        return reply.code(202).send(res);
      });
      app.post('/api/attempts/:id/submit-async', student, async (request, reply) => {
        const params = parse(z.object({ id: z.string().min(1).max(64) }), request.params);
        const res = await service.submitAsync(principalOf(request).userId, params.id);
        return reply.code(202).send(res);
      });
      app.get('/api/quizzes/evaluations/:id', student, async (request) => {
        const params = parse(z.object({ id: z.string().min(1).max(64) }), request.params);
        return service.getAsyncEvaluation(principalOf(request).userId, params.id);
      });
      app.get('/api/attempts/:id/async-status', student, async (request) => {
        const params = parse(z.object({ id: z.string().min(1).max(64) }), request.params);
        return service.getAsyncEvaluation(principalOf(request).userId, params.id);
      });

      // Canonical REST /api/results
      app.get('/api/results', student, async (request) => service.overview(principalOf(request).userId));
      app.get('/api/results/:id', student, async (request) => {
        const params = parse(z.object({ id: z.string().min(1).max(64) }), request.params);
        return { resultId: params.id, overview: await service.overview(principalOf(request).userId) };
      });

      const teacher = { preHandler: deps.guard('teacher') };
      app.post('/api/quizzes/generate', teacher, async (request) => {
        const body = parse(generateQuestionBody, request.body);
        return service.createGeneratedQuestion(principalOf(request).userId, body);
      });
      app.get('/api/quizzes/review-queue', teacher, async (request) => {
        const query = parse(
          z.object({
            status: z.enum(['pending', 'approved', 'rejected']).optional(),
            topicId: z.string().optional(),
          }),
          request.query,
        );
        return service.listReviewQueue(query.status, query.topicId);
      });
      app.post('/api/quizzes/review/:id/approve', teacher, async (request) => {
        const params = parse(z.object({ id: z.string().uuid() }), request.params);
        const body = parse(approveQuestionBody, request.body);
        return service.approveGeneratedQuestion(principalOf(request).userId, params.id, body);
      });
      app.post('/api/quizzes/review/:id/reject', teacher, async (request) => {
        const params = parse(z.object({ id: z.string().uuid() }), request.params);
        const body = parse(rejectQuestionBody, request.body);
        return service.rejectGeneratedQuestion(principalOf(request).userId, params.id, body.reason);
      });
    },
  };
}
