import '@fastify/cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../platform/config.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import { disableBody, emailCodeBody, enableBody, forgotBody, levelBody, loginBody, normalizeBackupCode, registerBody, resetBody, verifyBody } from './schemas.js';
import type { AuthService, LoginOutcome, RequestContext } from './service.js';

export const SESSION_COOKIE = 'm3ta_session';
export const TRUST_COOKIE = 'm3ta_trust';

const contextOf = (request: FastifyRequest): RequestContext => ({
  ip: request.ip,
  userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'].slice(0, 200) : null,
});

export function registerAuthRoutes(app: FastifyInstance, deps: { service: AuthService; config: Config; guard: Guard; signedIn: Guard }): void {
  const { service, config, guard, signedIn } = deps;

  const cookieBase = { httpOnly: true, sameSite: 'lax' as const, secure: config.secureCookies, path: '/' };

  /** Writes the cookies for a finished sign-in and builds the response body the frontend expects. */
  async function respond(reply: FastifyReply, outcome: LoginOutcome): Promise<{ status: 'authenticated'; user: Awaited<ReturnType<AuthService['me']>> } | { status: 'two_factor_required'; challengeId: string; expiresInSec: number }> {
    if (outcome.kind === 'challenge') return { status: 'two_factor_required', challengeId: outcome.challengeId, expiresInSec: outcome.expiresInSec };
    void reply.setCookie(SESSION_COOKIE, outcome.sessionToken, outcome.sessionMaxAgeSec === null ? cookieBase : { ...cookieBase, maxAge: outcome.sessionMaxAgeSec });
    if (outcome.trustToken) void reply.setCookie(TRUST_COOKIE, outcome.trustToken, { ...cookieBase, maxAge: 30 * 86400 });
    return { status: 'authenticated', user: await service.me(outcome.user.id) };
  }

  // Every request: who is this? (Cookie → principal, or null.)
  app.addHook('onRequest', async (request) => {
    request.principal = await service.authenticate(request.cookies[SESSION_COOKIE]);
  });

  app.post('/api/auth/register', async (request, reply) => {
    const body = parse(registerBody, request.body);
    const outcome = await service.register(body, contextOf(request));
    return reply.code(201).send(await respond(reply, outcome));
  });

  app.post('/api/auth/login', async (request, reply) => {
    const body = parse(loginBody, request.body);
    const outcome = await service.login(body, contextOf(request), request.cookies[TRUST_COOKIE]);
    return reply.send(await respond(reply, outcome));
  });

  app.post('/api/auth/2fa/verify', async (request, reply) => {
    const body = parse(verifyBody, request.body);
    const code = body.kind === 'backup' ? normalizeBackupCode(body.code) : body.code.replace(/\s/g, '');
    const outcome = await service.verifyTwoFactor({ ...body, code }, contextOf(request));
    return reply.send(await respond(reply, outcome));
  });

  app.post('/api/auth/logout', async (request, reply) => {
    await service.logout(request.cookies[SESSION_COOKIE]);
    void reply.clearCookie(SESSION_COOKIE, cookieBase);
    return reply.code(204).send();
  });

  // `sending` is false only while developing with no mail server. It says nothing about whether the account exists.
  app.post('/api/auth/password/forgot', async (request, reply) => {
    const body = parse(forgotBody, request.body);
    await service.forgotPassword(body.email, contextOf(request));
    return reply.code(202).send({ status: 'accepted', sending: service.emailRequired || config.env === 'production' });
  });

  app.post('/api/auth/password/reset', async (request, reply) => {
    const body = parse(resetBody, request.body);
    await service.resetPassword(body.token, body.password, contextOf(request));
    void reply.clearCookie(SESSION_COOKIE, cookieBase);
    return reply.send({ status: 'password_changed' });
  });

  app.post('/api/auth/2fa/setup', { preHandler: guard() }, async (request) => service.beginMfaSetup(principalOf(request).userId));

  app.post('/api/auth/2fa/enable', { preHandler: guard() }, async (request) => {
    const body = parse(enableBody, request.body);
    return service.enableMfa(principalOf(request).userId, body.code);
  });

  app.post('/api/auth/2fa/disable', { preHandler: guard() }, async (request, reply) => {
    const body = parse(disableBody, request.body);
    await service.disableMfa(principalOf(request).userId, body.password, body.code);
    return reply.code(204).send();
  });

  app.put('/api/me/level', { preHandler: guard('student') }, async (request, reply) => {
    await service.setLevel(principalOf(request).userId, parse(levelBody, request.body).level);
    return reply.code(204).send();
  });

  app.post('/api/auth/email/verify', { preHandler: signedIn() }, async (request, reply) => {
    await service.verifyEmail(principalOf(request).userId, parse(emailCodeBody, request.body).code);
    return reply.code(204).send();
  });

  app.post('/api/auth/email/resend', { preHandler: signedIn() }, async (request, reply) => {
    await service.resendEmailCode(principalOf(request).userId);
    return reply.code(202).send({ status: 'sent' });
  });

  app.get('/api/me', { preHandler: signedIn() }, async (request) => service.me(principalOf(request).userId));
}
