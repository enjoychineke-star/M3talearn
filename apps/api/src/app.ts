import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import { createAdmin, type AdminApi } from './modules/admin/index.js';
import { createAuth, type AuthApi } from './modules/auth/index.js';
import { createAuthoring } from './modules/authoring/index.js';
import type { QuestionWriter } from './modules/authoring/index.js';
import { createExams } from './modules/exams/index.js';
import { createFlashcards, type CardWriter } from './modules/flashcards/index.js';
import { createNotes, type NotesApi } from './modules/notes/index.js';
import { createClasses } from './modules/classes/index.js';
import { createCommunity } from './modules/community/index.js';
import { createCurriculum } from './modules/curriculum/index.js';
import { createGuidance } from './modules/guidance/index.js';
import { createInsights } from './modules/insights/index.js';
import { createPayments, type PaymentGateway } from './modules/payments/index.js';
import { createPlanner } from './modules/planner/index.js';
import { createTutor, needsCare } from './modules/tutor/index.js';
import type { TutorModel } from './modules/tutor/index.js';
import { createNotifications, type MailTransport } from './modules/notifications/index.js';
import { createQuizzes } from './modules/quizzes/index.js';
import { PAID_ROUTES } from './paid-routes.js';
import type { Config } from './platform/config.js';
import type { Database } from './platform/db.js';
import { serveFrontend } from './platform/frontend.js';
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
  /** Loads the questions made from the curriculum notes. The server does this when it starts; most tests do without. */
  readonly loadQuestionBank: () => Promise<{ questions: number; changed: boolean }>;
}

export async function buildApp(deps: { config: Config; db: Database; mail?: MailTransport; now?: () => number; tutorModel?: TutorModel; questionWriter?: QuestionWriter; cardWriter?: CardWriter; paymentGateway?: PaymentGateway; prepared?: boolean }): Promise<Platform> {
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
  // `prepared`: prepare.ts already did this for this version, so a server that starts often need not.
  if (!deps.prepared) await curriculum.sync();
  const quizzes = createQuizzes({ db, limiter, guard: auth.guard });
  const classes = createClasses({ db, limiter, guard: auth.guard, auth: auth.api, quizzes: quizzes.api, curriculum: curriculum.api });

  const clock = deps.now ? () => new Date(deps.now?.() ?? Date.now()) : undefined;
  const exams = createExams({ db, limiter, guard: auth.guard, quizzes: quizzes.api, curriculum: curriculum.api, ...(clock ? { now: clock } : {}) });
  const guidance = createGuidance({ db, limiter, guard: auth.guard, quizzes: quizzes.api, curriculum: curriculum.api, exams: exams.api, ...(clock ? { now: clock } : {}) });
  const planner = createPlanner({ db, limiter, guard: auth.guard, quizzes: quizzes.api, guidance: guidance.api, ...(clock ? { now: clock } : {}) });
  const insights = createInsights({ db, limiter, guard: auth.guard, quizzes: quizzes.api, planner: planner.api, guidance: guidance.api, ...(clock ? { now: clock } : {}) });
  const authoring = createAuthoring({ db, limiter, guard: auth.guard, quizzes: quizzes.api, curriculum: curriculum.api, config: config.authoring, provider: config.tutor, log, ...(deps.questionWriter ? { writer: deps.questionWriter } : {}), ...(clock ? { now: clock } : {}) });
  const notes = createNotes({ db, limiter, guard: auth.guard, ...(clock ? { now: clock } : {}) });
  const flashcards = createFlashcards({ db, limiter, guard: auth.guard, notes: notes.api, quizzes: quizzes.api, curriculum: curriculum.api, guidance: guidance.api, config: config.flashcards, provider: config.tutor, log, ...(deps.cardWriter ? { writer: deps.cardWriter } : {}), ...(clock ? { now: clock } : {}) });
  const admin = createAdmin({ db, config, guard: auth.guard, auth: auth.api, classes: classes.api, quizzes: quizzes.api, ...(deps.now ? { now: () => new Date(deps.now?.() ?? Date.now()) } : {}) });
  const tutor = createTutor({ db, limiter, guard: auth.guard, config: config.tutor, quizzes: quizzes.api, curriculum: curriculum.api, auth: auth.api, admin: admin.api, notifications: notifications.api, publicUrl: config.publicUrl, log, ...(deps.tutorModel ? { model: deps.tutorModel } : {}), ...(clock ? { now: clock } : {}) });

  const payments = createPayments({ db, config, limiter, guard: auth.guard, auth: auth.api, admin: admin.api, notifications: notifications.api, log, ...(deps.paymentGateway ? { gateway: deps.paymentGateway } : {}), ...(clock ? { now: clock } : {}) });

  const community = createCommunity({ db, limiter, guard: auth.guard, auth: auth.api, admin: admin.api, notes: notes.api, flashcards: flashcards.api, quizzes: quizzes.api, curriculum: curriculum.api, notifications: notifications.api, publicUrl: config.publicUrl, ...(clock ? { now: clock } : {}) });

  // Who may use what needs a plan is decided here, once, for every module. Anyone a route's own guard will refuse is left to it.
  app.addHook('preHandler', async (request) => {
    const who = request.principal;
    // A child asking for help is never shown a price first. The tutor answers these itself, without the AI.
    const message = request.routeOptions.url === '/api/tutor/messages' ? (request.body as { message?: unknown } | undefined)?.message : undefined;
    if (typeof message === 'string' && needsCare(message.trim())) return;
    if (who?.role === 'student' && PAID_ROUTES.has(`${request.method} ${request.routeOptions.url ?? ''}`) && (who.emailVerified || !config.smtpUrl)) await payments.api.requireAccess(who);
  });

  auth.registerRoutes(app);
  curriculum.registerRoutes(app);
  quizzes.registerRoutes(app);
  classes.registerRoutes(app);
  admin.registerRoutes(app);
  exams.registerRoutes(app);
  guidance.registerRoutes(app);
  planner.registerRoutes(app);
  tutor.registerRoutes(app);
  authoring.registerRoutes(app);
  notes.registerRoutes(app);
  flashcards.registerRoutes(app);
  insights.registerRoutes(app);
  payments.registerRoutes(app);
  community.registerRoutes(app);

  app.get('/api/health', async () => ({ status: 'ok' }));

  if (config.frontendDir) await serveFrontend(app, config.frontendDir);

  const registerWorker = (runner: JobRunner): void => {
    notifications.registerWorker(runner);
    auth.registerWorker(runner);
    insights.registerWorker(runner);
    planner.registerWorker(runner);
    tutor.registerWorker(runner);
    authoring.registerWorker(runner);
    flashcards.registerWorker(runner);
    payments.registerWorker(runner);
    community.registerWorker(runner);
    runner.every('platform.rate-limit-purge', 60 * 60_000, async () => void (await limiter.purge()));
    runner.every('platform.jobs-purge', 6 * 60 * 60_000, async ({ db: jobsDb }) => void (await purgeFinishedJobs(jobsDb)));
  };

  const loadQuestionBank = () => quizzes.api.syncBank(curriculum.api.allNotes().map((t, position) => ({ id: t.id, name: t.name, subject: t.subjectName, level: t.level, position, facts: t.facts })));

  return { app, loadQuestionBank, registerWorker, auth: auth.api, admin: admin.api, notes: notes.api };
}
