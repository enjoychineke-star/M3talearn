import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { resolve } from 'node:path';

/** What the website may load. No inline scripts, nothing from other sites except the Google fonts. */
export const POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

/** The microphone is for asking the tutor by voice. Photos come from the phone's own camera app, so the site never needs the camera. */
export const PERMISSIONS = 'microphone=(self), camera=(), geolocation=(), payment=()';

/** Serves the built website next to the API, so both share one address and the session cookie stays first-party. */
export async function serveFrontend(app: FastifyInstance, dir: string): Promise<void> {
  app.addHook('onRequest', async (request, reply) => {
    if (!isApi(request.url)) void reply.header('Content-Security-Policy', POLICY).header('Permissions-Policy', PERMISSIONS);
  });
  await app.register(fastifyStatic, {
    root: resolve(dir),
    index: ['index.html'],
    dotfiles: 'deny',
    cacheControl: false,
    // Built files carry a hash of their content in the name; everything else must be checked for a newer version.
    setHeaders: (res, path) => {
      const built = /[\\/]assets[\\/]/.test(path);
      void res.setHeader('Cache-Control', built ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
  // Pages such as /dashboard exist only in the browser: opening or refreshing one gets the app itself.
  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split('?')[0] ?? '';
    const isPage = (request.method === 'GET' || request.method === 'HEAD') && !isApi(request.url) && !/\.[^/]+$/.test(path);
    if (isPage) return reply.sendFile('index.html');
    return reply.code(404).send({ error: { code: 'not_found', message: 'Not found.' } });
  });
}

const isApi = (url: string): boolean => /^\/api(?:[/?]|$)/.test(url);
