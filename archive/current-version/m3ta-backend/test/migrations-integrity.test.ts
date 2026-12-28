import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverMigrations } from '../src/platform/migrate.ts';
import { isReadOnlyQuery } from '../src/platform/db.ts';

const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src');

describe('PostgreSQL migrations & read/write routing integrity', () => {
  it('discovers all platform and module SQL migrations in valid sequential order', () => {
    const migrations = discoverMigrations(srcRoot);
    assert.ok(migrations.length >= 15, `Expected at least 15 migrations, found ${migrations.length}`);

    const byOwner = new Map<string, number[]>();
    for (const m of migrations) {
      assert.match(m.checksum, /^[0-9a-f]{64}$/, `Valid SHA-256 checksum for ${m.owner}/${m.name}`);
      assert.ok(m.sql.trim().length > 20, `${m.owner}/${m.name} has SQL content`);

      // Check balanced parentheses across DDL statements
      let depth = 0;
      for (const ch of m.sql) {
        if (ch === '(') depth += 1;
        if (ch === ')') depth -= 1;
        assert.ok(depth >= 0, `Unexpected ')' in ${m.owner}/${m.name}`);
      }
      assert.equal(depth, 0, `Unbalanced parentheses in ${m.owner}/${m.name}`);

      const seq = Number.parseInt(m.name.slice(0, 3), 10);
      const list = byOwner.get(m.owner) ?? [];
      list.push(seq);
      byOwner.set(m.owner, list);
    }

    for (const [owner, seqs] of byOwner) {
      for (let i = 0; i < seqs.length; i += 1) {
        assert.equal(seqs[i], i + 1, `${owner} migration sequence gap at index ${i}: ${seqs.join(',')}`);
      }
    }
  });

  it('includes all Phase 2 through Phase 6 database tables', () => {
    const migrations = discoverMigrations(srcRoot);
    const allSql = migrations.map((m) => m.sql).join('\n');

    const expectedTables = [
      // Phase 2
      'schools',
      'school_members',
      'class_assignments',
      // Phase 3
      'async_quiz_evaluations',
      // Phase 5
      'payment_transactions',
      'subscriptions',
      // Phase 6
      'university_faculties',
      'university_departments',
      'department_members',
      'lti_platforms',
      'lti_grade_syncs',
      'courseware_repositories',
      'courseware_resources',
    ];

    for (const table of expectedTables) {
      const re = new RegExp(`CREATE TABLE\\s+(?:IF NOT EXISTS\\s+)?${table}\\b`, 'i');
      assert.match(allSql, re, `Missing CREATE TABLE for ${table}`);
    }
  });

  it('routes read-only SQL queries to replicas and locks/mutations to primary', () => {
    // Safe for read replica
    assert.equal(isReadOnlyQuery('SELECT id, name FROM university_faculties WHERE school_id = $1'), true);
    assert.equal(isReadOnlyQuery('  WITH agg AS (SELECT * FROM schools) SELECT * FROM agg'), true);

    // Must stay on primary
    assert.equal(isReadOnlyQuery('SELECT * FROM jobs WHERE status = $1 FOR UPDATE SKIP LOCKED'), false);
    assert.equal(isReadOnlyQuery('SELECT pg_advisory_xact_lock(7243001)'), false);
    assert.equal(isReadOnlyQuery('INSERT INTO payment_transactions (reference) VALUES ($1)'), false);
    assert.equal(isReadOnlyQuery('UPDATE schools SET seats = $2 WHERE id = $1'), false);
    assert.equal(isReadOnlyQuery('DELETE FROM focus_marks WHERE day < $1'), false);
  });
});
