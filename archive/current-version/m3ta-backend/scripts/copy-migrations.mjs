// Copies every migrations/*.sql next to the compiled JavaScript, because tsc only emits .js files.
import { cpSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../src/', import.meta.url).pathname;
const out = new URL('../dist/', import.meta.url).pathname;

/** @param {string} dir */
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'migrations') {
        const target = join(out, full.slice(root.length));
        mkdirSync(target, { recursive: true });
        cpSync(full, target, { recursive: true });
      } else {
        walk(full);
      }
    }
  }
}
walk(root);
