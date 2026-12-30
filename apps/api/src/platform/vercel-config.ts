import { loadConfig, type Config } from './config.js';

/** The direct address: the pooled one refuses the time limit we set on every connection. */
export const vercelDatabaseUrl = (env: NodeJS.ProcessEnv): string | undefined => env['DATABASE_URL_UNPOOLED'] || env['DATABASE_URL'];

/** The usual settings, with what Vercel already knows filled in. Anything set by hand wins. */
export function vercelConfig(env: NodeJS.ProcessEnv): Config {
  const live = env['VERCEL_ENV'] === 'production';
  const host = (live ? env['VERCEL_PROJECT_PRODUCTION_URL'] : undefined) ?? env['VERCEL_URL'];
  const publicUrl = (live ? env['PUBLIC_URL'] : undefined) ?? (host ? `https://${host}` : undefined);
  if (!publicUrl) throw new Error('PUBLIC_URL is not set');
  const own = [publicUrl.replace(/\/$/, ''), ...[env['VERCEL_URL'], env['VERCEL_BRANCH_URL']].filter((h) => h).map((h) => `https://${h}`)];
  const config = loadConfig({
    ...env,
    NODE_ENV: 'production',
    DATABASE_URL: vercelDatabaseUrl(env),
    PUBLIC_URL: publicUrl,
    ALLOWED_ORIGINS: env['ALLOWED_ORIGINS'] ?? [...new Set(own)].join(','),
    // Vercel replaces X-Forwarded-For itself, so it can be trusted there.
    TRUST_PROXY: 'true',
    FRONTEND_DIR: undefined,
  });
  if (!config.smtpUrl) throw new Error('SMTP_URL is not set, so no e-mail could be sent');
  return config;
}
