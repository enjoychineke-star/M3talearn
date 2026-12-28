import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { LEVELS, SUBJECTS, slugify, topicSeeds } from '../src/modules/curriculum/data.js';
import { CurriculumService } from '../src/modules/curriculum/service.js';
import { Client, signedIn, startWorld, type TestWorld } from './helpers.js';

const EXPECTED = ['mathematics', 'english', 'physics', 'chemistry', 'biology', 'crs', 'literature', 'government'];

describe('curriculum: the catalogue', () => {
  const seeds = topicSeeds();

  it('covers the eight subjects at all six levels', () => {
    assert.deepEqual(SUBJECTS.map((s) => s.id), EXPECTED);
    for (const subject of EXPECTED) {
      for (const level of LEVELS) {
        const count = seeds.filter((t) => t.subject === subject && t.level === level).length;
        assert.ok(count >= 5, `${subject} ${level} has only ${count} topics`);
      }
    }
  });

  it('has unique ids, readable names and positions that count up from 1', () => {
    assert.equal(new Set(seeds.map((t) => t.id)).size, seeds.length, 'duplicate topic id');
    for (const t of seeds) {
      assert.match(t.id, /^[a-z]+\.(jss[123]|ss[123])\.[a-z0-9-]+$/, t.id);
      assert.ok(t.name.length >= 3 && t.name.length <= 120, t.name);
      assert.equal(t.name, t.name.trim());
    }
    for (const subject of EXPECTED) {
      for (const level of LEVELS) {
        const positions = seeds.filter((t) => t.subject === subject && t.level === level).map((t) => t.position);
        assert.deepEqual(positions, positions.map((_, i) => i + 1));
      }
    }
  });

  it('explains where junior-secondary content is a foundation taken from another school subject', () => {
    for (const id of ['physics', 'chemistry', 'biology', 'literature', 'government']) {
      assert.ok(SUBJECTS.find((s) => s.id === id)?.note, id);
    }
    assert.equal(SUBJECTS.find((s) => s.id === 'mathematics')?.note, null);
  });

  it('makes slugs from names', () => {
    assert.equal(slugify("Newton's laws of motion"), 'newtons-laws-of-motion');
    assert.equal(slugify('HCF & LCM: factors'), 'hcf-and-lcm-factors');
  });
});

describe('curriculum: the database and the endpoint', () => {
  let w: TestWorld;
  before(async () => {
    w = await startWorld();
  });
  after(async () => w.close());

  it('loads the whole catalogue when the app starts', async () => {
    const row = await w.db.first<{ n: number }>('SELECT count(*)::int AS n FROM curriculum_topics WHERE active');
    assert.equal(row?.n, topicSeeds().length);
  });

  it('can be synced again, and from two places at once, without duplicates', async () => {
    const service = new CurriculumService(w.db);
    await Promise.all([service.sync(), service.sync(), service.sync()]);
    const row = await w.db.first<{ n: number }>('SELECT count(*)::int AS n FROM curriculum_topics');
    assert.equal(row?.n, topicSeeds().length);
  });

  it('adds, renames and retires topics without deleting any', async () => {
    const subject = SUBJECTS[0];
    assert.ok(subject);
    const edited = [{ ...subject, levels: { ...subject.levels, jss1: 'Whole numbers and place value; A brand new topic' } }];
    await new CurriculumService(w.db, edited).sync();
    const total = await w.db.first<{ n: number }>('SELECT count(*)::int AS n FROM curriculum_topics');
    assert.ok((total?.n ?? 0) >= topicSeeds().length + 1, 'nothing deleted, one added');
    const retired = await w.db.first<{ active: boolean }>(`SELECT active FROM curriculum_topics WHERE id = 'mathematics.jss1.fractions'`);
    assert.equal(retired?.active, false);
    await new CurriculumService(w.db).sync(); // back to the real catalogue
    assert.equal((await w.db.first<{ active: boolean }>(`SELECT active FROM curriculum_topics WHERE id = 'mathematics.jss1.fractions'`))?.active, true);
    assert.equal((await w.db.first<{ active: boolean }>(`SELECT active FROM curriculum_topics WHERE name = 'A brand new topic'`))?.active, false);
  });

  it('is for signed-in people only', async () => {
    const res = await new Client(w.app).req('GET', '/api/curriculum');
    assert.equal(res.status, 401);
  });

  it('lists everything in teaching order, for any role', async () => {
    for (const role of ['student', 'teacher'] as const) {
      const s = await signedIn(w, role);
      const res = await s.client.req('GET', '/api/curriculum');
      assert.equal(res.status, 200);
      const body = res.body as { levels: Array<{ id: string; stage: string }>; subjects: Array<{ id: string; levels: Array<{ level: string; topics: Array<{ id: string; name: string }> }> }> };
      assert.deepEqual(body.levels.map((l) => l.id), [...LEVELS]);
      assert.deepEqual(body.levels.map((l) => l.stage), ['junior', 'junior', 'junior', 'senior', 'senior', 'senior']);
      assert.deepEqual(body.subjects.map((x) => x.id), EXPECTED);
      const maths = body.subjects[0];
      assert.deepEqual(maths?.levels.map((l) => l.level), [...LEVELS]);
      assert.equal(maths?.levels[0]?.topics[0]?.id, 'mathematics.jss1.whole-numbers-and-place-value');
    }
  });

  it('filters by subject and level, and rejects anything else', async () => {
    const s = await signedIn(w, 'student');
    const res = await s.client.req('GET', '/api/curriculum?subject=physics&level=ss2');
    const body = res.body as { subjects: Array<{ id: string; levels: Array<{ level: string; topics: unknown[] }> }> };
    assert.equal(body.subjects.length, 1);
    assert.equal(body.subjects[0]?.id, 'physics');
    assert.deepEqual(body.subjects[0]?.levels.map((l) => l.level), ['ss2']);
    assert.ok((body.subjects[0]?.levels[0]?.topics.length ?? 0) > 5);
    assert.equal((await s.client.req('GET', '/api/curriculum?level=ss9')).status, 422);
    assert.equal((await s.client.req('GET', "/api/curriculum?subject=x'%20OR%201=1")).status, 422);
    const none = await s.client.req('GET', '/api/curriculum?subject=latin');
    assert.deepEqual((none.body as { subjects: unknown[] }).subjects, []);
  });
});
