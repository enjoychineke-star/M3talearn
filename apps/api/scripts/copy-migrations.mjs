// Copies every migrations/*.sql next to the compiled JavaScript, because tsc only emits .js files.
import { cpSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../src/', import.meta.url));
const out = fileURLToPath(new URL('../dist/', import.meta.url));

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
