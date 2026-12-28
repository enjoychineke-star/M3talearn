import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * The rules that keep this a modular monolith instead of a tangle:
 *   1. A module may import another module only through its index.ts (its public interface).
 *   2. Nothing inside a module imports the composition root (app.ts) or opens its own database connection.
 *   3. A module reads and writes only the tables its own migrations create.
 *   4. No foreign keys across modules (so any module can move to its own database or service later).
 * If one of these fails, the fix is to go through the other module's interface, not to relax the test.
 */
const src = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const modulesDir = join(src, 'modules');
const moduleNames = readdirSync(modulesDir).filter((n) => statSync(join(modulesDir, n)).isDirectory());

function files(dir: string, ext: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? files(full, ext) : full.endsWith(ext) ? [full] : [];
  });
}

const ownerOfFile = (file: string): string => {
  const rel = relative(src, file).split(sep);
  return rel[0] === 'modules' ? (rel[1] as string) : rel[0] === 'platform' ? 'platform' : 'root';
};

/** table name -> owning module, from CREATE TABLE in each module's migrations. */
function tableOwners(): Map<string, string> {
  const owners = new Map<string, string>();
  for (const file of files(src, '.sql')) {
    const owner = ownerOfFile(file);
    for (const m of readFileSync(file, 'utf8').matchAll(/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?([a-z_]+)/gi)) owners.set((m[1] as string).toLowerCase(), owner);
  }
  return owners;
}

describe('module boundaries', () => {
  it('has the modules the architecture promises', () => {
    assert.deepEqual(
      [...moduleNames].sort(),
      ['admin', 'assessment', 'auth', 'classes', 'community', 'curriculum', 'essays', 'flashcards', 'insights', 'integrations', 'notes', 'notifications', 'planner', 'quizzes', 'tutor', 'uploads', 'voice'],
    );
    for (const name of moduleNames) assert.ok(statSync(join(modulesDir, name, 'index.ts')).isFile(), `${name} has a public index.ts`);
  });

  it('modules import each other only through index.ts', () => {
    const problems: string[] = [];
    for (const file of files(modulesDir, '.ts')) {
      const owner = ownerOfFile(file);
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
        const target = resolve(dirname(file), (m[1] as string).replace(/\.js$/, ''));
        const rel = relative(src, target).split(sep);
        if (rel[0] === 'modules' && rel[1] !== owner) {
          const inner = rel.slice(2).join('/');
          if (inner !== 'index') problems.push(`${relative(src, file)} imports ${m[1]} (reaches into ${rel[1]}/${inner})`);
        }
      }
    }
    assert.deepEqual(problems, []);
  });

  it('no module imports the composition root, the server, or opens its own database connection', () => {
    const problems: string[] = [];
    for (const file of files(modulesDir, '.ts')) {
      const text = readFileSync(file, 'utf8');
      if (/from\s+['"][./]*\/?(?:app|server|worker)\.js['"]/.test(text)) problems.push(`${relative(src, file)} imports the composition root`);
      if (/from\s+['"]pg['"]/.test(text)) problems.push(`${relative(src, file)} imports pg directly (use the Db interface)`);
    }
    assert.deepEqual(problems, []);
  });

  it('platform code does not depend on any module', () => {
    const problems: string[] = [];
    for (const file of files(join(src, 'platform'), '.ts')) {
      if (/from\s+['"]\.\.\/modules\//.test(readFileSync(file, 'utf8'))) problems.push(relative(src, file));
    }
    assert.deepEqual(problems, []);
  });

  it('each module touches only its own tables', () => {
    const owners = tableOwners();
    assert.ok(owners.size >= 10, 'found the tables');
    const problems: string[] = [];
    for (const file of files(modulesDir, '.ts')) {
      const owner = ownerOfFile(file);
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+([a-z_]+)\b/g)) {
        const table = m[1] as string;
        const tableOwner = owners.get(table);
        if (tableOwner !== undefined && tableOwner !== owner) problems.push(`${relative(src, file)} uses ${tableOwner}'s table "${table}"`);
      }
    }
    assert.deepEqual(problems, []);
  });

  it('has no foreign keys across modules', () => {
    const owners = tableOwners();
    const problems: string[] = [];
    for (const file of files(src, '.sql')) {
      const owner = ownerOfFile(file);
      for (const m of readFileSync(file, 'utf8').matchAll(/REFERENCES\s+([a-z_]+)/gi)) {
        const target = owners.get((m[1] as string).toLowerCase());
        if (target !== undefined && target !== owner) problems.push(`${relative(src, file)} references ${target}'s table ${m[1]}`);
      }
    }
    assert.deepEqual(problems, []);
  });
});
