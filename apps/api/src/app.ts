import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { resolve } from 'node:path';
import { createAdmin, type AdminApi } from './modules/admin/index.js';
import { createAuth, type AuthApi } from './modules/auth/index.js';
import { createAuthoring } from './modules/authoring/index.js';
import type { QuestionWriter } from './modules/authoring/index.js';
import { createFlashcards, type CardWriter } from './modules/flashcards/index.js';
import { createNotes, type NotesApi } from './modules/notes/index.js';
import { createClasses } from './modules/classes/index.js';
import { createCurriculum } from './modules/curriculum/index.js';
import { createInsights } from './modules/insights/index.js';
import { createPlanner } from './modules/planner/index.js';
import { createTutor } from './modules/tutor/index.js';
import type { TutorModel } from './modules/tutor/index.js';
import { createNotifications, type MailTransport } from './modules/notifications/index.js';
import { createQuizzes } from './modules/quizzes/index.js';
import type { Config } from './platform/config.js';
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
  readonly notes: NotesApi;
}

export async function buildApp(deps: { config: Config; db: Database; mail?: MailTransport; now?: () => number; tutorModel?: TutorModel; questionWriter?: QuestionWriter; cardWriter?: CardWriter }): Promise<Platform> {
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
  const notifications = createNotifications({ config, log, ...(deps.mail ? { mail: deps.mail } : {}) });
  const auth = createAuth({ config, db, limiter, notifications: notifications.api, ...(deps.now ? { now: deps.now } : {}) });
  const curriculum = createCurriculum({ db, guard: auth.guard });
  await curriculum.sync();
  const quizzes = createQuizzes({ db, limiter, guard: auth.guard });
  const classes = createClasses({ db, limiter, guard: auth.guard, auth: auth.api, quizzes: quizzes.api });

  const clock = deps.now ? () => new Date(deps.now?.() ?? Date.now()) : undefined;
  const planner = createPlanner({ db, limiter, guard: auth.guard, quizzes: quizzes.api, ...(clock ? { now: clock } : {}) });
  const insights = createInsights({ db, limiter, guard: auth.guard, quizzes: quizzes.api, planner: planner.api, ...(clock ? { now: clock } : {}) });
  const tutor = createTutor({ db, limiter, guard: auth.guard, config: config.tutor, quizzes: quizzes.api, log, ...(deps.tutorModel ? { model: deps.tutorModel } : {}), ...(clock ? { now: clock } : {}) });
  const authoring = createAuthoring({ db, limiter, guard: auth.guard, quizzes: quizzes.api, curriculum: curriculum.api, config: config.authoring, provider: config.tutor, log, ...(deps.questionWriter ? { writer: deps.questionWriter } : {}), ...(clock ? { now: clock } : {}) });
  const notes = createNotes({ db, limiter, guard: auth.guard, ...(clock ? { now: clock } : {}) });
  const flashcards = createFlashcards({ db, limiter, guard: auth.guard, notes: notes.api, config: config.flashcards, provider: config.tutor, log, ...(deps.cardWriter ? { writer: deps.cardWriter } : {}), ...(clock ? { now: clock } : {}) });
  const admin = createAdmin({ db, config, guard: auth.guard, auth: auth.api, classes: classes.api, quizzes: quizzes.api, ...(deps.now ? { now: () => new Date(deps.now?.() ?? Date.now()) } : {}) });

  auth.registerRoutes(app);
  curriculum.registerRoutes(app);
  quizzes.registerRoutes(app);
  classes.registerRoutes(app);
  admin.registerRoutes(app);
  planner.registerRoutes(app);
  tutor.registerRoutes(app);
  authoring.registerRoutes(app);
  notes.registerRoutes(app);
  flashcards.registerRoutes(app);
  insights.registerRoutes(app);

  app.get('/api/health', async () => ({ status: 'ok' }));

  if (config.frontendDir) {
    await app.register(fastifyStatic, { root: resolve(config.frontendDir), index: ['index.html'], dotfiles: 'deny' });
  }

  const registerWorker = (runner: JobRunner): void => {
    notifications.registerWorker(runner);
    auth.registerWorker(runner);
    insights.registerWorker(runner);
    planner.registerWorker(runner);
    tutor.registerWorker(runner);
    authoring.registerWorker(runner);
    flashcards.registerWorker(runner);
    runner.every('platform.rate-limit-purge', 60 * 60_000, async () => void (await limiter.purge()));
    runner.every('platform.jobs-purge', 6 * 60 * 60_000, async ({ db: jobsDb }) => void (await purgeFinishedJobs(jobsDb)));
  };

  return { app, registerWorker, auth: auth.api, admin: admin.api, notes: notes.api };
}
