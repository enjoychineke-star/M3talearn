import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AnthropicClient } from '../../platform/ai/anthropic.js';
import type { CircuitBreaker } from '../../platform/ai/breaker.js';
import type { AuthoringConfig, TutorConfig } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { WorkerRegistry } from '../../platform/jobs.js';
import type { Logger } from '../../platform/logger.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { CurriculumApi } from '../curriculum/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import { QUIZ_LENGTH } from '../quizzes/index.js';
import { AuthoringService, bankBody, bankQuery, coverageQuery, draftBody, generateBody, listQuery, reviewBody, withdrawBody } from './service.js';
import { AnthropicQuestionWriter, UnavailableWriter, type QuestionWriter } from './writer.js';

const idParams = z.object({ id: z.string().min(1).max(64) });

export type { QuestionWriter, WriteRequest, WriteResult } from './writer.js';

/**
 * Authoring module: where quiz questions come from. Questions are drafted (by AI or by a teacher), checked by code where
 * possible, and held in a queue. Nothing reaches students until a teacher or admin approves it; approving hands the
 * question to the quizzes module. The writer sits behind an interface, like the tutor's model.
 */
export interface AuthoringModule {
  registerRoutes(app: FastifyInstance): void;
  registerWorker(registry: WorkerRegistry): void;
}

export function writerFor(provider: TutorConfig): QuestionWriter {
  if (provider.provider === 'anthropic' && provider.apiKey) return new AnthropicQuestionWriter(new AnthropicClient({ apiKey: provider.apiKey, baseUrl: provider.baseUrl, model: provider.model }));
  return new UnavailableWriter();
}

export function createAuthoring(deps: {
  db: Db;
  limiter: RateLimiter;
  guard: Guard;
  quizzes: Pick<QuizzesApi, 'publishQuestion' | 'retireQuestion' | 'questionIds' | 'bank'>;
  curriculum: Pick<CurriculumApi, 'find' | 'list'>;
  config: AuthoringConfig;
  provider: TutorConfig;
  log: Logger;
  writer?: QuestionWriter;
  breaker?: CircuitBreaker;
  now?: () => Date;
}): AuthoringModule {
  const service = new AuthoringService({
    db: deps.db,
    limiter: deps.limiter,
    writer: deps.writer ?? writerFor(deps.provider),
    quizzes: { publishQuestion: deps.quizzes.publishQuestion, retireQuestion: deps.quizzes.retireQuestion, questionIds: deps.quizzes.questionIds, bank: deps.quizzes.bank, quizLength: QUIZ_LENGTH },
    curriculum: deps.curriculum,
    config: deps.config,
    provider: deps.provider,
    log: deps.log,
    now: deps.now ?? (() => new Date()),
    ...(deps.breaker ? { breaker: deps.breaker } : {}),
  });
  return {
    registerRoutes(app) {
      const staff = { preHandler: deps.guard('teacher', 'admin') };
      app.post('/api/authoring/generate', staff, async (request, reply) => {
        const body = parse(generateBody, request.body);
        // A request nobody is waiting for any more stops spending.
        const stop = new AbortController();
        reply.raw.on('close', () => {
          if (!reply.raw.writableFinished) stop.abort();
        });
        return service.generate(principalOf(request).userId, body, stop.signal);
      });
      app.post('/api/authoring/drafts', staff, async (request, reply) => {
        const draft = await service.addDraft(principalOf(request).userId, parse(draftBody, request.body));
        return reply.code(201).send(draft);
      });
      app.get('/api/authoring/drafts', staff, async (request) => service.list(principalOf(request).userId, parse(listQuery, request.query)));
      app.get('/api/authoring/coverage', staff, async (request) => ({ topics: await service.coverage(parse(coverageQuery, request.query)) }));
      app.get('/api/authoring/bank', staff, async (request) => ({ questions: await service.starters(parse(bankQuery, request.query).topicId) }));
      app.post('/api/authoring/bank/:id', staff, async (request) => {
        const { id } = parse(idParams, request.params);
        return service.decideStarter(principalOf(request).userId, id, parse(bankBody, request.body));
      });
      app.post('/api/authoring/drafts/:id/review', staff, async (request) => {
        const { id } = parse(idParams, request.params);
        return service.review(principalOf(request).userId, id, parse(reviewBody, request.body));
      });
      app.post('/api/authoring/drafts/:id/withdraw', staff, async (request) => {
        const { id } = parse(idParams, request.params);
        return service.withdraw(principalOf(request).userId, id, parse(withdrawBody, request.body).note);
      });
    },
    registerWorker(registry) {
      registry.every('authoring.purge', 24 * 60 * 60_000, () => service.purge());
    },
  };
}
