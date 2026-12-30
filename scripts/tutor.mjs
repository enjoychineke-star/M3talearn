/**
 * Gives the AI tutor its key.
 *
 *   npm run tutor
 *
 * You paste the key here yourself; it never shows on the screen. Nothing is saved until the key has answered a test
 * question. It then goes in apps/api/.env (never committed) and, if you say yes, to the live site on Vercel.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ask, doneAsking } from './ask.mjs';
import { api, root } from './dev-env.mjs';

const MODEL = 'claude-haiku-5-5';

console.log('\nThis switches on the real AI tutor. You need an API key from https://platform.claude.com');
console.log('  1. Sign in, open Billing and buy a small amount of credit.');
console.log('  2. Set a monthly spend limit there too, so a mistake can never cost much.');
console.log('  3. Open API keys, make one called M3taLearn, and copy it.');
console.log('Press Ctrl+C to stop at any time.\n');

const key = await ask('Paste the key (nothing shows while you paste), then press Enter: ', (a) => /^sk-ant-[\w-]{20,}$/.test(a), 'That is not a whole key. It starts with sk-ant-.', { secret: true });

console.log('\nAsking the AI a test question...');
let answer;
try {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: 1000, output_config: { effort: 'low' }, messages: [{ role: 'user', content: 'What is 3/4 + 1/6? Reply with the fraction only.' }] }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const said = String(body?.error?.message ?? '');
    const why = /credit balance/i.test(said) ? 'The account has no credit yet. Open Billing and buy some, then run this again.'
      : response.status === 401 ? 'The key was refused. Copy it again, whole, or make a new one.'
      : response.status === 429 ? 'The account has reached its limit. Check the spend limit, or wait a minute and try again.'
      : response.status >= 500 ? 'The AI service is busy. Try again in a few minutes.'
      : `The AI service said no (${response.status}).`;
    console.error(`\nIt did not work, so nothing was saved. ${why}`);
    process.exit(1);
  }
  answer = (body.content ?? []).flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('').trim();
} catch {
  console.error('\nThe AI service could not be reached, so nothing was saved. Check your internet connection and try again.');
  process.exit(1);
}
console.log(`It works. 3/4 + 1/6 = ${answer || '(no answer)'}`);

const file = join(api, '.env');
const kept = (existsSync(file) ? readFileSync(file, 'utf8') : '').split(/\r?\n/).filter((line) => !/^\s*(TUTOR_PROVIDER|ANTHROPIC_API_KEY)\s*=/.test(line));
while (kept.length > 0 && kept.at(-1) === '') kept.pop();
writeFileSync(file, [...kept, 'TUTOR_PROVIDER="anthropic"', `ANTHROPIC_API_KEY="${key}"`, ''].join('\n'), { mode: 0o600 });
console.log('Saved on this computer.');

if (existsSync(join(root, '.vercel', 'project.json'))) {
  const live = await ask('\nAlso give it to the live site? Students get the AI tutor after the next deploy. (yes/no): ', (a) => /^(y|yes|n|no)$/i.test(a), 'Type yes or no.');
  if (/^y/i.test(live)) {
    const add = (name, value) => spawnSync(`vercel env add ${name} --environment production --sensitive --force`, { cwd: root, shell: true, input: value, encoding: 'utf8' });
    // The switch goes last: it must never be on without a key.
    for (const [name, value] of [['ANTHROPIC_API_KEY', key], ['TUTOR_PROVIDER', 'anthropic']]) {
      const added = add(name, value);
      if (added.status !== 0) {
        console.error(`${name}: could not be saved on Vercel. Are you signed in? Try "vercel login", then run this again.`);
        process.exit(1);
      }
    }
    console.log('Saved on Vercel. It starts with the next deploy.');
  }
}
doneAsking();
