/** Asks for things in the terminal. A secret answer never shows on the screen. */
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

let quiet = false;
const screen = new Writable({ write(chunk, _encoding, done) { if (!quiet) process.stdout.write(chunk); done(); } });
const rl = createInterface({ input: process.stdin, output: screen, terminal: process.stdin.isTTY === true });
const lines = rl[Symbol.asyncIterator]();

export async function ask(question, accept, problem, { secret = false } = {}) {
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

export const doneAsking = () => rl.close();
