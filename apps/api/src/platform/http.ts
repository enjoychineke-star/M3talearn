import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import type { Config } from './config.js';
import { AppError, validation } from './errors.js';
import type { Principal, Role } from './principal.js';

/** Validates untrusted input (body, params, query). Throws a 422 that lists the first problem per field. */
export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data as z.infer<S>;
  throw validation('Some of the details look wrong.', fieldsOf(result.error));
}

function fieldsOf(error: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : '_';
    if (!(key in fields)) fields[key] = issue.message;
  }
  return fields;
}

/** A route guard: signed in, and (optionally) one of the allowed roles. Built by the auth module. */
export type Guard = (...roles: Role[]) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

/** The signed-in person; throws if a route forgot to use a guard. */
export function principalOf(request: FastifyRequest): Principal {
  if (!request.principal) throw new AppError(401, 'unauthorized', 'Sign in to continue.');
  return request.principal;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Headers, CSRF defence, error shape. Everything here applies to every module. */
export function registerHttp(app: FastifyInstance, config: Config): void {
  const allowed = new Set(config.allowedOrigins);
  app.decorateRequest('principal', null);
  // JSON only. (Fastify also accepts text/plain by default, which is how cross-site forms are usually smuggled in.)
  app.removeContentTypeParser('text/plain');

  app.addHook('onRequest', async (request, reply) => {
    void reply.header('X-Content-Type-Options', 'nosniff');
    void reply.header('Referrer-Policy', 'same-origin');
    void reply.header('X-Frame-Options', 'DENY');
    void reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    if (config.env === 'production') void reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (request.url.startsWith('/api/')) void reply.header('Cache-Control', 'no-store');

    // CSRF: the session cookie is SameSite=Lax, and on top of that every state-changing request must come from
    // one of our own origins. Browsers always send Origin on these; a missing one is only accepted when the
    // browser says the request is same-origin (or there is no browser at all, as with scripts and tests).
    if (!SAFE_METHODS.has(request.method)) {
      const origin = request.headers.origin;
      if (origin !== undefined) {
        if (!allowed.has(origin)) throw new AppError(403, 'forbidden', 'Cross-site request blocked.');
      } else {
        const site = request.headers['sec-fetch-site'];
        if (site === 'cross-site' || site === 'same-site') throw new AppError(403, 'forbidden', 'Cross-site request blocked.');
      }
    }
  });

  // With a website to serve, serveFrontend answers unknown addresses instead.
  if (!config.frontendDir) app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: { code: 'not_found', message: 'Not found.' } }));

  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    if (error instanceof AppError) {
      if (error.extra.retryAfterSec !== undefined) void reply.header('Retry-After', String(error.extra.retryAfterSec));
      return reply.code(error.status).send({ error: { code: error.code, message: error.message, ...(error.extra.fields ? { fields: error.extra.fields } : {}) } });
    }
    if (error instanceof ZodError) {
      return reply.code(422).send({ error: { code: 'validation', message: 'Some of the details look wrong.', fields: fieldsOf(error) } });
    }
    const status = 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 400 && status < 500) {
      const message = status === 413 ? 'That request is too large.' : status === 415 ? 'Send JSON.' : 'The request could not be read.';
      return reply.code(status).send({ error: { code: 'validation', message } });
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'internal', message: 'Something went wrong on our side. Try again in a moment.', requestId: request.id } });
  });
}
