import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { resolve } from 'node:path';
import { createAdmin, type AdminApi } from './modules/admin/index.js';
import { createAssessment } from './modules/assessment/index.js';
import { createAuth, type AuthApi } from './modules/auth/index.js';
import { createClasses } from './modules/classes/index.js';
import { createCommunity } from './modules/community/index.js';
import { createCurriculum } from './modules/curriculum/index.js';
import { createEssays } from './modules/essays/index.js';
import { createFlashcards } from './modules/flashcards/index.js';
import { createInsights } from './modules/insights/index.js';
import { createIntegrations } from './modules/integrations/index.js';
import { createNotes } from './modules/notes/index.js';
import { createNotifications, type MailTransport } from './modules/notifications/index.js';
import { createPlanner } from './modules/planner/index.js';
import { createQuizzes } from './modules/quizzes/index.js';
import { createTutor } from './modules/tutor/index.js';
import type { TutorModel } from './modules/tutor/index.js';
import { createUploads } from './modules/uploads/index.js';
import { createVoice } from './modules/voice/index.js';
import type { Config } from './platform/config.js';
import { createCache } from './platform/cache.js';
import type { Database } from './platform/db.js';
import { registerHttp } from './platform/http.js';
import { JobRunner, purgeFinishedJobs } from './platform/jobs.js';
import type { Logger } from './platform/logger.js';
import { RateLimiter } from './platform/rate-limit.js';

/**
 * The composition root: the only place that knows every module. It creates each one, hands it the others'
 * public interfaces, and mounts their routes. Modules never import each other's internals.
 */
export interface Platform {
  readonly app: FastifyInstance;
  /** Registers every module's background work on a runner. Used by the worker process (and by tests). */
  readonly registerWorker: (runner: JobRunner) => void;
  readonly auth: AuthApi;
  readonly admin: AdminApi;
}

export async function buildApp(deps: { config: Config; db: Database; mail?: MailTransport; now?: () => number; tutorModel?: TutorModel }): Promise<Platform> {
  const { config, db } = deps;
  const app = Fastify({
    logger: config.logLevel === 'silent' ? false : { level: config.logLevel, redact: ['req.headers.cookie', 'req.headers.authorization'] },
    trustProxy: config.trustProxy,
    bodyLimit: 64 * 1024,
    // Reject strange keys-in-URLs and huge parameter lists early.
    routerOptions: { maxParamLength: 100 },
  });
  const log: Logger = app.log;

  registerHttp(app, config);
  await app.register(cookie);

  const limiter = new RateLimiter(db);
  const cache = createCache();
  const notifications = createNotifications({ config, log, db, ...(deps.mail ? { mail: deps.mail } : {}) });
  const auth = createAuth({ config, db, limiter, notifications: notifications.api, ...(deps.now ? { now: deps.now } : {}) });
  const curriculum = createCurriculum({ db, guard: auth.guard });
  await curriculum.sync();
  const quizzes = createQuizzes({ db, limiter, guard: auth.guard, cache });
  const classes = createClasses({ db, limiter, guard: auth.guard, auth: auth.api, quizzes: quizzes.api });

  const clock = deps.now ? () => new Date(deps.now?.() ?? Date.now()) : undefined;
  const assessment = createAssessment({ db, limiter, guard: auth.guard });
  const planner = createPlanner({ db, limiter, guard: auth.guard, quizzes: quizzes.api, ...(clock ? { now: clock } : {}) });
  const insights = createInsights({ db, limiter, guard: auth.guard, quizzes: quizzes.api, planner: planner.api, assessment: assessment.api, cache, ...(clock ? { now: clock } : {}) });
  const tutor = createTutor({ db, limiter, guard: auth.guard, config: config.tutor, log, ...(deps.tutorModel ? { model: deps.tutorModel } : {}), ...(clock ? { now: clock } : {}) });
  const admin = createAdmin({ db, config, guard: auth.guard, auth: auth.api, classes: classes.api, quizzes: quizzes.api, ...(deps.now ? { now: () => new Date(deps.now?.() ?? Date.now()) } : {}) });
  const notes = createNotes({ db, guard: auth.guard });
  const flashcards = createFlashcards({
    db,
    limiter,
    guard: auth.guard,
    notes: notes.api,
    config: config.flashcards,
    provider: config.tutor,
    log,
    ...(clock ? { now: clock } : {}),
  });
  const essays = createEssays({ db, guard: auth.guard });
  const uploads = createUploads({ db, guard: auth.guard });
  const voice = createVoice({ db, limiter, guard: auth.guard });
  const community = createCommunity({ db, limiter, guard: auth.guard, auth: auth.api, notes: notes.api });
  const integrations = createIntegrations({ db, limiter, guard: auth.guard, auth: auth.api });

  auth.registerRoutes(app);
  curriculum.registerRoutes(app);
  quizzes.registerRoutes(app);
  classes.registerRoutes(app);
  admin.registerRoutes(app);
  planner.registerRoutes(app);
  tutor.registerRoutes(app);
  insights.registerRoutes(app);
  notes.registerRoutes(app);
  flashcards.registerRoutes(app);
  essays.registerRoutes(app);
  uploads.registerRoutes(app);
  voice.registerRoutes(app);
  community.registerRoutes(app);
  assessment.registerRoutes(app);
  integrations.registerRoutes(app);
  notifications.registerRoutes(app, auth.guard);

  app.get('/api/health', async () => ({ status: 'ok' }));

  if (config.frontendDir) {
    await app.register(fastifyStatic, { root: resolve(config.frontendDir), index: ['index.html'], dotfiles: 'deny' });
  }

  const registerWorker = (runner: JobRunner): void => {
    notifications.registerWorker(runner);
    auth.registerWorker(runner);
    quizzes.registerWorker(runner);
    insights.registerWorker(runner);
    planner.registerWorker(runner);
    tutor.registerWorker(runner);
    flashcards.registerWorker(runner);
    runner.every('platform.rate-limit-purge', 60 * 60_000, async () => void (await limiter.purge()));
    runner.every('platform.jobs-purge', 6 * 60 * 60_000, async ({ db: jobsDb }) => void (await purgeFinishedJobs(jobsDb)));
  };

  return { app, registerWorker, auth: auth.api, admin: admin.api };
}
