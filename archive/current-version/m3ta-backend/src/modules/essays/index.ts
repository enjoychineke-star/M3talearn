import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import {
  createPromptBody,
  EssaysService,
  overrideSubmissionBody,
  submitEssayBody,
  type EssayPromptRow,
  type EssaySubmissionRow,
} from './service.js';

export type { EssayPromptRow, EssaySubmissionRow } from './service.js';

export interface EssaysApi {
  submissionCount(studentId: string): Promise<number>;
}

export interface EssaysModule {
  readonly api: EssaysApi;
  registerRoutes(app: FastifyInstance): void;
}

export function createEssays(deps: { db: Db; guard: Guard }): EssaysModule {
  const service = new EssaysService(deps.db);
  return {
    api: {
      submissionCount: async (studentId) => {
        const rows = await deps.db.query<{ count: number }>(
          'SELECT count(*)::int AS count FROM essay_submissions WHERE student_id = $1',
          [studentId],
        );
        return rows[0]?.count ?? 0;
      },
    },
    registerRoutes(app) {
      // Anyone signed in can view essay prompts
      app.get('/api/essays/prompts', { preHandler: deps.guard() }, async () => {
        return service.listPrompts();
      });

      // Teacher creates essay prompt
      app.post('/api/essays/prompts', { preHandler: deps.guard('teacher') }, async (request) => {
        const body = parse(createPromptBody, request.body);
        return service.createPrompt(principalOf(request).userId, body);
      });

      // Student submits essay
      app.post('/api/essays/submissions', { preHandler: deps.guard('student') }, async (request) => {
        const principal = principalOf(request);
        const body = parse(submitEssayBody, request.body);
        return service.submitEssay(principal.userId, principal.name, body);
      });

      // Student or teacher views submission details
      app.get('/api/essays/submissions/:id', { preHandler: deps.guard() }, async (request) => {
        const principal = principalOf(request);
        const params = parse(z.object({ id: z.string().uuid() }), request.params);
        return service.getSubmission(principal.userId, principal.role, params.id);
      });

      // Teacher lists submissions
      app.get('/api/teacher/essays/submissions', { preHandler: deps.guard('teacher') }, async (request) => {
        const query = parse(z.object({ promptId: z.string().uuid().optional() }), request.query);
        return service.listForTeacher(query.promptId);
      });

      // Teacher overrides score and feedback
      app.post('/api/teacher/essays/submissions/:id/override', { preHandler: deps.guard('teacher') }, async (request) => {
        const principal = principalOf(request);
        const params = parse(z.object({ id: z.string().uuid() }), request.params);
        const body = parse(overrideSubmissionBody, request.body);
        return service.override(principal.userId, params.id, body);
      });
    },
  };
}
