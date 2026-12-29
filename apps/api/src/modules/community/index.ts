import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { WorkerRegistry } from '../../platform/jobs.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AdminApi } from '../admin/index.js';
import type { AuthApi } from '../auth/index.js';
import type { CurriculumApi } from '../curriculum/index.js';
import type { FlashcardsApi } from '../flashcards/index.js';
import type { NotesApi } from '../notes/index.js';
import type { Notifications } from '../notifications/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import { answerBody, CommunityService, feedQuery, postBody, reportBody, reviewBody, targetBody } from './service.js';

/**
 * Community module: questions and answers, shared notes and decks, and quiz challenges, for people who are mostly under
 * 18. Others only ever see a first name and a class. There are no private messages, and no person's id ever leaves the
 * server except to admins. What may be written is decided in safety.ts, before anything is saved.
 */
export interface CommunityModule {
  registerRoutes(app: FastifyInstance): void;
  registerWorker(registry: WorkerRegistry): void;
}

const idParams = z.object({ id: z.string().min(1).max(64) });
const keyParams = z.object({ key: z.coerce.number().int().min(0).max(8.64e15) });

export function createCommunity(deps: {
  db: Db; limiter: RateLimiter; guard: Guard; auth: AuthApi; admin: AdminApi; notes: NotesApi; flashcards: FlashcardsApi; quizzes: QuizzesApi; curriculum: CurriculumApi; notifications: Notifications; publicUrl: string; now?: () => Date;
}): CommunityModule {
  const service = new CommunityService({ ...deps, now: deps.now ?? (() => new Date()) });
  return {
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };
      const member = { preHandler: deps.guard('student', 'teacher') };
      const admin = { preHandler: deps.guard('admin') };
      const id = (request: { params: unknown }): string => parse(idParams, request.params).id;

      app.get('/api/community', member, async (request) => service.home(principalOf(request)));
      app.post('/api/community/agree', member, async (request) => service.agree(principalOf(request)));
      app.get('/api/community/posts', member, async (request) => service.feed(principalOf(request), parse(feedQuery, request.query)));
      app.post('/api/community/posts', student, async (request, reply) => reply.code(201).send(await service.create(principalOf(request), parse(postBody, request.body))));
      app.get('/api/community/posts/:id', member, async (request) => service.post(principalOf(request), id(request)));
      app.post('/api/community/posts/:id/answers', member, async (request, reply) => reply.code(201).send(await service.answer(principalOf(request), id(request), parse(answerBody, request.body).body)));
      app.post('/api/community/posts/:id/save', student, async (request) => service.save(principalOf(request), id(request)));
      app.post('/api/community/posts/:id/take', student, async (request) => service.take(principalOf(request), id(request)));
      app.post('/api/community/answers/:id/accept', student, async (request) => service.accept(principalOf(request), parse(z.object({ id: z.string().uuid() }), request.params).id));
      app.get('/api/community/challengeable', student, async (request) => service.challengeable(principalOf(request)));
      app.post('/api/community/helpful', member, async (request) => service.vote(principalOf(request), parse(targetBody, request.body)));
      app.post('/api/community/delete', member, async (request) => service.remove(principalOf(request), parse(targetBody, request.body)));
      app.post('/api/community/report', member, async (request) => service.report(principalOf(request), parse(reportBody, request.body)));
      app.post('/api/community/block', member, async (request) => service.block(principalOf(request), parse(targetBody, request.body)));
      app.get('/api/community/blocks', member, async (request) => service.blocks(principalOf(request)));
      app.delete('/api/community/blocks/:key', member, async (request) => service.unblock(principalOf(request), parse(keyParams, request.params).key));

      app.get('/api/admin/community', admin, async () => service.queue());
      app.post('/api/admin/community/review', admin, async (request) => service.review(principalOf(request), parse(reviewBody, request.body)));
      app.post('/api/admin/community/unmute/:id', admin, async (request) => service.unmute(principalOf(request), id(request)));
    },
    registerWorker(registry) {
      registry.every('community.purge', 24 * 60 * 60_000, () => service.purge());
    },
  };
}
