import '@fastify/cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../platform/config.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import {
  disableBody,
  enableBody,
  forgotBody,
  loginBody,
  normalizeBackupCode,
  refreshTokenBody,
  registerBody,
  resetBody,
  revokeTokenBody,
  securityLogsQuery,
  verifyBody,
  verifyEmailConfirmBody,
  verifyEmailRequestBody,
} from './schemas.js';
import type { AuthService, LoginOutcome, RequestContext } from './service.js';

export const SESSION_COOKIE = 'm3ta_session';
export const TRUST_COOKIE = 'm3ta_trust';

const contextOf = (request: FastifyRequest): RequestContext => ({
  ip: request.ip,
  userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'].slice(0, 200) : null,
});

export function registerAuthRoutes(app: FastifyInstance, deps: { service: AuthService; config: Config; guard: Guard }): void {
  const { service, config, guard } = deps;

  const cookieBase = { httpOnly: true, sameSite: 'lax' as const, secure: config.secureCookies, path: '/' };

  /** Writes the cookies for a finished sign-in and builds the response body the frontend expects. */
  function respond(reply: FastifyReply, outcome: LoginOutcome): { status: 'authenticated'; user: { id: string; name: string; email: string; role: string } } | { status: 'two_factor_required'; challengeId: string; expiresInSec: number } {
    if (outcome.kind === 'challenge') return { status: 'two_factor_required', challengeId: outcome.challengeId, expiresInSec: outcome.expiresInSec };
    void reply.setCookie(SESSION_COOKIE, outcome.sessionToken, outcome.sessionMaxAgeSec === null ? cookieBase : { ...cookieBase, maxAge: outcome.sessionMaxAgeSec });
    if (outcome.trustToken) void reply.setCookie(TRUST_COOKIE, outcome.trustToken, { ...cookieBase, maxAge: 30 * 86400 });
    return { status: 'authenticated', user: outcome.user };
  }

  // Dual authentication hook: checks Authorization: Bearer <jwt> first, falls back to session cookie
  app.addHook('onRequest', async (request) => {
    let token: string | undefined = undefined;
    const authHeader = request.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else {
      token = request.cookies[SESSION_COOKIE];
    }
    request.principal = await service.authenticate(token);
  });

  app.post('/api/auth/register', async (request, reply) => {
    const body = parse(registerBody, request.body);
    const outcome = await service.register(body, contextOf(request));
    return reply.code(201).send(respond(reply, outcome));
  });

  app.post('/api/auth/login', async (request, reply) => {
    const body = parse(loginBody, request.body);
    const outcome = await service.login(body, contextOf(request), request.cookies[TRUST_COOKIE]);
    return reply.send(respond(reply, outcome));
  });

  // JWT Token issuance & rotation
  app.post('/api/auth/token', async (request, reply) => {
    if (request.body && typeof request.body === 'object') {
      const body = parse(loginBody, request.body);
      const outcome = await service.login(body, contextOf(request), request.cookies[TRUST_COOKIE]);
      if (outcome.kind === 'challenge') {
        return reply.code(200).send({ status: 'two_factor_required', challengeId: outcome.challengeId, expiresInSec: outcome.expiresInSec });
      }
      return reply.code(200).send(await service.issueTokens(outcome.user, contextOf(request)));
    }
    if (request.principal) {
      return reply.code(200).send(await service.issueTokens({
        id: request.principal.userId,
        name: request.principal.name,
        email: '',
        role: request.principal.role,
      }, contextOf(request)));
    }
    return reply.code(401).send({ error: { code: 'unauthorized', message: 'Provide credentials or sign in.' } });
  });

  app.post('/api/auth/token/refresh', async (request, reply) => {
    const body = parse(refreshTokenBody, request.body);
    return reply.code(200).send(await service.rotateRefreshToken(body.refreshToken, contextOf(request)));
  });

  app.post('/api/auth/token/revoke', async (request, reply) => {
    const body = parse(revokeTokenBody, request.body);
    await service.revokeRefreshToken(body.refreshToken, contextOf(request));
    return reply.code(204).send();
  });

  // Email verification endpoints
  app.post('/api/auth/verify-email/request', { preHandler: guard() }, async (request) => {
    const body = request.body ? parse(verifyEmailRequestBody, request.body) : {};
    return service.requestEmailVerification(principalOf(request).userId, contextOf(request), body.email);
  });

  app.post('/api/auth/verify-email/confirm', async (request) => {
    const body = parse(verifyEmailConfirmBody, request.body);
    return service.confirmEmailVerification(request.principal?.userId, body, contextOf(request));
  });

  app.get('/api/auth/verify-email/status', { preHandler: guard() }, async (request) => {
    return service.getEmailVerificationStatus(principalOf(request).userId);
  });

  // Security audit logs
  app.get('/api/auth/security-logs', { preHandler: guard() }, async (request) => {
    const query = parse(securityLogsQuery, request.query);
    const p = principalOf(request);
    return { logs: await service.listSecurityLogs(p.userId, p.role, query.limit) };
  });

  app.post('/api/auth/2fa/verify', async (request, reply) => {
    const body = parse(verifyBody, request.body);
    const code = body.kind === 'backup' ? normalizeBackupCode(body.code) : body.code.replace(/\s/g, '');
    const outcome = await service.verifyTwoFactor({ ...body, code }, contextOf(request));
    return reply.send(respond(reply, outcome));
  });

  app.post('/api/auth/logout', async (request, reply) => {
    await service.logout(request.cookies[SESSION_COOKIE]);
    void reply.clearCookie(SESSION_COOKIE, cookieBase);
    return reply.code(204).send();
  });

  app.post('/api/auth/password/forgot', async (request, reply) => {
    const body = parse(forgotBody, request.body);
    await service.forgotPassword(body.email, contextOf(request));
    return reply.code(202).send({ status: 'accepted' });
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

  app.get('/api/me', { preHandler: guard() }, async (request) => service.me(principalOf(request).userId));

  // Canonical REST /api/users endpoints
  app.get('/api/users/me', { preHandler: guard() }, async (request) => service.me(principalOf(request).userId));
  app.get('/api/users/:id', { preHandler: guard() }, async (request) => {
    const params = request.params as { id?: string };
    const targetId = params.id === 'me' ? principalOf(request).userId : (params.id ?? principalOf(request).userId);
    return service.me(targetId);
  });
}
