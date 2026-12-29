/**
 * Connects M3taLearn to a mail account, so password resets and sign-up codes really arrive.
 *
 *   npm run email
 *
 * Nothing is saved until a test message has gone out. The settings go in apps/api/.env, which is never committed.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import nodemailer from 'nodemailer';
import { api } from './dev-env.mjs';

let quiet = false;
const screen = new Writable({ write(chunk, _encoding, done) { if (!quiet) process.stdout.write(chunk); done(); } });
const rl = createInterface({ input: process.stdin, output: screen, terminal: process.stdin.isTTY === true });
const lines = rl[Symbol.asyncIterator]();

async function ask(question, accept, problem, { secret = false } = {}) {
  for (;;) {
    rl.setPrompt(question);
    rl.prompt();
    quiet = secret;
    const { value, done } = await lines.next();
    if (secret) process.stdout.write('\n');
    quiet = false;
    if (done) process.exit(1);
    const answer = value.trim();
    if (accept(answer)) return answer;
    console.log(problem);
  }
}

console.log('\nThis connects a mail account to M3taLearn. For Gmail you need an "app password":');
console.log('  1. Turn on 2-Step Verification in your Google account.');
console.log('  2. Open https://myaccount.google.com/apppasswords and make one called M3taLearn.');
console.log('Your normal Gmail password will not work. Press Ctrl+C to stop at any time.\n');

const address = await ask('Send emails from this address: ', (a) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(a), 'Type an email address.');
const gmail = /@(gmail|googlemail)\.com$/i.test(address);
let host = 'smtp.gmail.com';
let port = 465;
let user = address;
if (!gmail) {
  host = await ask('Mail server (your mail provider lists it as "SMTP server"; smtp.gmail.com for Google Workspace): ', (a) => /^[a-z0-9.-]+$/i.test(a), 'Type a server name, like smtp.example.com.');
  port = Number(await ask('Port (usually 465 or 587): ', (a) => /^\d{1,5}$/.test(a) && Number(a) > 0 && Number(a) < 65536, 'Type a number, like 587.'));
  user = (await ask(`Username (press Enter to use ${address}): `, () => true, '')) || address;
}
const typed = await ask(`${gmail ? 'App password' : 'Password'} (nothing shows while you type or paste): `, (a) => a.length > 0, 'Type the password.', { secret: true });
// Google shows app passwords in four groups; the spaces are not part of them.
const password = gmail ? typed.replace(/\s/g, '') : typed;
rl.close();

const local = host === 'localhost' || host === '127.0.0.1';
// On ports other than 465 the connection starts plain, so insist that it is encrypted before the password is sent.
const url = `${port === 465 ? 'smtps' : 'smtp'}://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}${port === 465 || local ? '' : '?requireTLS=true'}`;
const from = `M3taLearn <${address}>`;

console.log('\nSending a test message...');
try {
  await nodemailer.createTransport({ url, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 20_000 }).sendMail({
    from,
    to: address,
    subject: 'M3taLearn can send email',
    text: 'This is the test message from M3taLearn. Password resets and sign-up codes will now be sent from this address.\n',
  });
} catch (error) {
  const why = {
    EAUTH: gmail ? 'Google refused the password. Use an app password, not your normal one, and check it was copied whole.' : 'The mail server refused the username or password.',
    EDNS: 'That mail server could not be found. Check the server name and your internet connection.',
    ECONNECTION: 'The mail server could not be reached. Check the server, the port and your internet connection.',
    ETIMEDOUT: 'The mail server did not answer. Check the port. Some networks block sending mail.',
    ESOCKET: 'The mail server could not be reached safely. Check the server, the port and your internet connection.',
  }[error?.code];
  console.error(`\nIt did not work, so nothing was saved. ${why ?? 'The mail server said:'}`);
  console.error(`(${error?.code ?? 'error'}: ${String(error?.response ?? error?.message ?? error).split('\n')[0]})`);
  process.exit(1);
}

const file = join(api, '.env');
const kept = (existsSync(file) ? readFileSync(file, 'utf8') : '').split(/\r?\n/).filter((line) => !/^\s*(SMTP_URL|MAIL_FROM)\s*=/.test(line));
while (kept.length > 0 && kept.at(-1) === '') kept.pop();
writeFileSync(file, [...kept, `SMTP_URL="${url}"`, `MAIL_FROM="${from}"`, ''].join('\n'), { mode: 0o600 });
console.log(`\nIt works. Look for "M3taLearn can send email" in ${address} (check spam too).`);
console.log('Now restart M3taLearn: press Ctrl+C where it is running, then "npm run dev".');
