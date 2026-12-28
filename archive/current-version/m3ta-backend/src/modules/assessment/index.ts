import type { FastifyInstance } from 'fastify';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import {
  AssessmentService,
  assessmentSubmissionBody,
  type AssessmentDashboardProfile,
  type AssessmentInput,
  type AssessmentView,
  type TopicRating,
} from './service.js';

export type { AssessmentDashboardProfile, AssessmentInput, AssessmentView, TopicRating };
export { assessmentSubmissionBody, topicRatingSchema } from './service.js';

/**
 * Public API for the Assessment module.
 * Other modules (such as insights and planner) communicate through this interface
 * to retrieve self-assessed difficult topics and baseline study parameters.
 */
export interface AssessmentApi {
  getProfileForDashboard(userId: string): Promise<AssessmentDashboardProfile | null>;
  getDifficultTopics(userId: string): Promise<Array<{ topicId: string; topicName: string; subject: string }>>;
  getStatus(userId: string): Promise<{ completed: boolean; careerInterest?: string; gradeLevel?: string }>;
  getLatest(userId: string): Promise<AssessmentView | null>;
  submit(userId: string, input: AssessmentInput): Promise<AssessmentView>;
}

export interface AssessmentModule {
  readonly api: AssessmentApi;
  registerRoutes(app: FastifyInstance): void;
}

export function createAssessment(deps: {
  db: Db;
  limiter: RateLimiter;
  guard: Guard;
}): AssessmentModule {
  const service = new AssessmentService({ db: deps.db, limiter: deps.limiter });

  return {
    api: {
      getProfileForDashboard: (userId) => service.getProfileForDashboard(userId),
      getDifficultTopics: (userId) => service.getDifficultTopics(userId),
      getStatus: (userId) => service.getStatus(userId),
      getLatest: (userId) => service.getLatest(userId),
      submit: (userId, input) => service.submit(userId, input),
    },
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };
      const user = (request: Parameters<typeof principalOf>[0]): string => principalOf(request).userId;

      app.post('/api/assessment', student, async (request, reply) => {
        const body = parse(assessmentSubmissionBody, request.body);
        return reply.code(201).send(await service.submit(user(request), body));
      });

      app.get('/api/assessment', student, async (request) => {
        const latest = await service.getLatest(user(request));
        return { assessment: latest };
      });

      app.get('/api/assessment/status', student, async (request) => {
        return service.getStatus(user(request));
      });

      app.get('/api/assessment/dashboard-profile', student, async (request) => {
        return { profile: await service.getProfileForDashboard(user(request)) };
      });

      // Canonical REST /api/students aliases
      app.get('/api/students/me/assessment', student, async (request) => {
        const latest = await service.getLatest(user(request));
        return { assessment: latest };
      });

      app.post('/api/students/me/assessment', student, async (request, reply) => {
        const body = parse(assessmentSubmissionBody, request.body);
        return reply.code(201).send(await service.submit(user(request), body));
      });

      app.get('/api/students/me/assessment/status', student, async (request) => {
        return service.getStatus(user(request));
      });
    },
  };
}
