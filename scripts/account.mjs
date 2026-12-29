/**
 * Makes a teacher, admin or student account on this computer. The website itself only makes student accounts.
 *
 *   npm run account        while "npm run dev" is running in another terminal
 */
import { spawnSync } from 'node:child_process';
import { connect } from 'node:net';
import { createInterface } from 'node:readline';
import { api, apiEnv, DB_PORT, WEB } from './dev-env.mjs';

const running = await new Promise((done) => {
  const socket = connect(DB_PORT, '127.0.0.1', () => { socket.end(); done(true); });
  socket.on('error', () => done(false));
});
if (!running) {
  console.error('M3taLearn is not running. Start it with "npm run dev" in another terminal, then try again.');
  process.exit(1);
}

const rl = createInterface({ input: process.stdin });
const lines = rl[Symbol.asyncIterator]();
async function ask(question, accept, problem) {
  for (;;) {
    process.stdout.write(question);
    const { value, done } = await lines.next();
    if (done) process.exit(1);
    const answer = value.trim();
    if (accept(answer)) return answer;
    console.log(problem);
  }
}
const role = (await ask('Teacher, admin or student? ', (a) => /^(teacher|admin|student)$/i.test(a), 'Type teacher, admin or student.')).toLowerCase();
const name = await ask('Full name: ', (a) => a.length >= 2, 'Type a name.');
const email = await ask('Email: ', (a) => /^\S+@\S+\.\S+$/.test(a), 'Type an email address.');
const password = await ask('Password (10 or more characters, shown as you type): ', (a) => a.length >= 10, 'Use at least 10 characters.');
rl.close();

const made = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/create-user.ts', '--role', role, '--name', name, '--email', email], {
  cwd: api,
  env: { ...process.env, ...apiEnv, M3TA_PASSWORD: password },
  stdio: ['ignore', 'inherit', 'inherit'],
});
if (made.status === 0) console.log(`Sign in at ${WEB}/login`);
process.exit(made.status ?? 1);
