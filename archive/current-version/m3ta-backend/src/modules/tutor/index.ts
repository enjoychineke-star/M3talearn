import type { FastifyInstance } from 'fastify';
import { Readable } from 'node:stream';
import type { TutorConfig } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { WorkerRegistry } from '../../platform/jobs.js';
import type { Logger } from '../../platform/logger.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import { AnthropicModel } from './anthropic-model.js';
import type { CircuitBreaker } from './breaker.js';
import { OfflineModel } from './offline-model.js';
import { evaluateCodeBody, explainMistakeBody, messageBody, TutorService } from './service.js';
import type { TutorModel, WireEvent } from './types.js';

export type { TutorModel, ModelEvent, ModelRequest } from './types.js';

/**
 * Tutor module: conversations with the AI tutor. The answer comes from a TutorModel (the built-in one or the Claude
 * API); this module adds everything around it that must not depend on which model that is: limits, timeouts, cost
 * control and the stream format. It is the first module intended to move to its own service: it needs only a
 * database for conversations and the signed-in student's id.
 */
export interface TutorModule {
  registerRoutes(app: FastifyInstance): void;
  registerWorker(registry: WorkerRegistry): void;
}

export function modelFor(config: TutorConfig): TutorModel {
  if (config.provider === 'anthropic' && config.apiKey) return new AnthropicModel({ apiKey: config.apiKey, baseUrl: config.baseUrl, model: config.model });
  return new OfflineModel();
}

const line = (event: WireEvent): string => `${JSON.stringify(event)}\n`;

export function createTutor(deps: {
  db: Db;
  limiter: RateLimiter;
  guard: Guard;
  config: TutorConfig;
  log: Logger;
  model?: TutorModel;
  breaker?: CircuitBreaker;
  maxConcurrent?: number;
  now?: () => Date;
}): TutorModule {
  const service = new TutorService({
    db: deps.db,
    limiter: deps.limiter,
    model: deps.model ?? modelFor(deps.config),
    config: deps.config,
    log: deps.log,
    now: deps.now ?? (() => new Date()),
    ...(deps.breaker ? { breaker: deps.breaker } : {}),
    ...(deps.maxConcurrent !== undefined ? { maxConcurrent: deps.maxConcurrent } : {}),
  });
  return {
    registerRoutes(app) {
      app.post('/api/tutor/messages', { preHandler: deps.guard('student') }, async (request, reply) => {
        const body = parse(messageBody, request.body);
        const stop = new AbortController();
        // The student closed the tab or pressed Stop: the connection ends before we finished writing.
        reply.raw.on('close', () => {
          if (!reply.raw.writableFinished) stop.abort();
        });
        const events = service.answer(principalOf(request).userId, body, stop.signal);
        // The first event decides between a normal HTTP error and a stream, so limits and outages get proper status codes.
        const first = await events.next();
        async function* lines(): AsyncGenerator<string> {
          try {
            if (!first.done) yield line(first.value);
            for await (const event of events) yield line(event);
          } catch {
            yield line({ type: 'error', code: 'server' });
          }
        }
        return reply
          .header('Content-Type', 'application/x-ndjson; charset=utf-8')
          .header('X-Accel-Buffering', 'no')
          .send(Readable.from(lines(), { objectMode: false }));
      });

      app.post('/api/tutor/explain-mistake', { preHandler: deps.guard('student') }, async (request, reply) => {
        const body = parse(explainMistakeBody, request.body);
        const stop = new AbortController();
        reply.raw.on('close', () => {
          if (!reply.raw.writableFinished) stop.abort();
        });
        const events = service.explainMistake(principalOf(request).userId, body, stop.signal);
        const first = await events.next();
        async function* lines(): AsyncGenerator<string> {
          try {
            if (!first.done) yield line(first.value);
            for await (const event of events) yield line(event);
          } catch {
            yield line({ type: 'error', code: 'server' });
          }
        }
        return reply
          .header('Content-Type', 'application/x-ndjson; charset=utf-8')
          .header('X-Accel-Buffering', 'no')
          .send(Readable.from(lines(), { objectMode: false }));
      });

      app.post('/api/tutor/evaluate-code', { preHandler: deps.guard('student') }, async (request) => {
        const body = parse(evaluateCodeBody, request.body);
        return service.evaluateCode(principalOf(request).userId, body);
      });
    },
    registerWorker(registry) {
      registry.every('tutor.purge', 6 * 60 * 60_000, () => service.purge());
    },
  };
}
