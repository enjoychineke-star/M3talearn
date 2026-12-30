import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { sha256 } from './platform/crypto.js';
import { JobRunner } from './platform/jobs.js';
import type { Database } from './platform/db.js';
import type { Platform } from './app.js';

const SWEEP_MS = 2 * 60_000;
const IDLE_DRAIN_MS = 30_000;
/** At most this many jobs after one request, so it ends well within the time limit. The rest go with the next one. */
const JOBS_PER_REQUEST = 20;

export type Handler = (request: IncomingMessage, response: ServerResponse) => Promise<void>;

/**
 * Runs the app where there is no always-on worker process. E-mails and other queued jobs are sent right after the
 * request that caused them (`later` keeps the machine awake for that), and a daily timer does the clean-up.
 */
export function createHandler(deps: { platform: Platform; db: Database; cronSecret: string | undefined; later: (work: Promise<unknown>) => void }): Handler {
  const { app } = deps.platform;
  const runner = new JobRunner(deps.db, app.log);
  deps.platform.registerWorker(runner);
  let drained = 0;
  let swept = Date.now();

  const background = async (): Promise<void> => {
    try {
      const ran = await runner.drain(JOBS_PER_REQUEST);
      if (ran > 0) app.log.info({ jobs: ran }, 'background work done');
      if (Date.now() - swept > SWEEP_MS) {
        swept = Date.now();
        await runner.runPeriodic('payments.sweep');
        await runner.drain(JOBS_PER_REQUEST);
      }
    } catch (error) {
      app.log.error({ err: error instanceof Error ? error.message : String(error) }, 'background work failed');
    }
  };

  const mayRunDaily = (request: IncomingMessage): boolean => deps.cronSecret !== undefined && deps.cronSecret.length >= 16 && timingSafeEqual(sha256(request.headers.authorization ?? ''), sha256(`Bearer ${deps.cronSecret}`));

  return async (request, response) => {
    if (request.url?.split('?')[0] === '/api/cron/daily') {
      const allowed = mayRunDaily(request);
      if (allowed) {
        await runner.runAllPeriodic();
        await runner.drain(200);
      }
      response.statusCode = allowed ? 204 : 404;
      response.end();
      return;
    }
    await app.ready();
    const done = new Promise<void>((resolve) => response.once('close', resolve));
    // Reading changes nothing, so it only looks for left-over jobs now and then.
    if (request.method !== 'GET' || Date.now() - drained > IDLE_DRAIN_MS) {
      drained = Date.now();
      // Asked for before answering: once the answer is out the machine may sleep at any moment, half-way through an e-mail.
      deps.later(done.then(background));
    }
    app.server.emit('request', request, response);
    await done;
  };
}
