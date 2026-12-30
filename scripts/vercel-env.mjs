/**
 * Gives the Vercel project the private settings the live site needs. Run it once, after "vercel link":
 *
 *   npm run vercel:env
 *
 * It copies the mail account from apps/api/.env (made by "npm run email") and makes two random secrets. Nothing is printed.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { api, root } from './dev-env.mjs';

const vercel = (args, input) => spawnSync(`vercel ${args}`, { cwd: root, shell: true, input, encoding: 'utf8' });

if (!existsSync(join(root, '.vercel', 'project.json'))) {
  console.error('This folder is not linked to a Vercel project yet. Run "vercel link" first.');
  process.exit(1);
}
if (existsSync(join(api, '.env'))) process.loadEnvFile(join(api, '.env'));
if (!process.env.SMTP_URL || !process.env.MAIL_FROM) {
  console.error('No mail account is connected yet. Run "npm run email" first.');
  process.exit(1);
}
const listed = vercel('env ls --environment production');
if (listed.status !== 0) {
  console.error('Vercel did not answer. Are you signed in? Try "vercel login".');
  process.exit(1);
}
const has = (name) => new RegExp(`\\b${name}\\b`).test(listed.stdout + listed.stderr);
const secret = () => randomBytes(32).toString('base64url');

// A new APP_SECRET would lock out everyone who uses two-factor sign-in, so existing secrets are never replaced.
const wanted = [
  ['SMTP_URL', process.env.SMTP_URL, true],
  ['MAIL_FROM', process.env.MAIL_FROM, true],
  ['APP_SECRET', secret(), false],
  ['CRON_SECRET', secret(), false],
];
for (const [name, value, replace] of wanted) {
  if (has(name) && !replace) {
    console.log(`${name}: already there, kept`);
    continue;
  }
  const added = vercel(`env add ${name} --environment production --sensitive${has(name) ? ' --force' : ''}`, value);
  if (added.status !== 0) {
    console.error(`${name}: could not be saved.\n${added.stderr.replaceAll(value, '<hidden>')}`);
    process.exit(1);
  }
  console.log(`${name}: saved`);
}
console.log(has('DATABASE_URL') ? 'DATABASE_URL: already there' : '\nStill needed: a database. In your Vercel project open Storage, and connect Neon (Postgres), region Frankfurt.');
