import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { LEVELS, SUBJECTS, TOPIC_NOTES, slugify, topicSeeds } from '../src/modules/curriculum/data.js';
import { CurriculumService } from '../src/modules/curriculum/service.js';
import { Client, signedIn, startWorld, type TestWorld } from './helpers.js';

const ALL_CLASSES = ['mathematics', 'english', 'crs'];
const SENIOR_ONLY = ['physics', 'chemistry', 'biology', 'literature', 'government'];
const EXPECTED = ['mathematics', 'english', 'basicscience', 'physics', 'chemistry', 'biology', 'crs', 'literature', 'government', 'irs', 'civic', 'economics', 'commerce', 'accounting', 'geography', 'history', 'agriculture', 'computer', 'furthermaths', 'socialstudies', 'businessstudies', 'basictechnology', 'homeeconomics', 'phe'];

describe('curriculum: the catalogue', () => {
  const seeds = topicSeeds();

  it('covers every subject, each at the classes that take it', () => {
    assert.deepEqual(SUBJECTS.map((s) => s.id), EXPECTED);
    for (const subject of EXPECTED) {
      const counts = LEVELS.map((level) => seeds.filter((t) => t.subject === subject && t.level === level).length);
      if (ALL_CLASSES.includes(subject)) assert.ok(counts.every((n) => n >= 5), `${subject}: ${counts.join()}`);
      assert.ok(counts.filter((n) => n > 0).length >= 3 && counts.every((n) => n === 0 || n >= 3), `${subject}: ${counts.join()}`);
    }
  });

  it('has notes for every topic that are fit to teach and to be made into questions', () => {
    assert.equal(TOPIC_NOTES.size, seeds.length);
    for (const t of TOPIC_NOTES.values()) {
      assert.ok(t.summary.length >= 20, t.id);
      assert.ok(t.facts.length >= 4, `${t.id} has only ${t.facts.length} facts`);
      for (const part of ['term', 'meaning'] as const) {
        const texts = t.facts.map((f) => f[part].toLowerCase());
        assert.equal(new Set(texts).size, texts.length, `${t.id} repeats a ${part}`);
      }
      for (const text of [t.summary, ...t.facts.flatMap((f) => [f.term, f.meaning])]) assert.equal(text.split('$').length % 2, 1, `${t.id}: unfinished maths in "${text}"`);
    }
  });

  it('knows the streams, and which subjects JAMB sets', () => {
    const tracks = (id: string) => SUBJECTS.find((s) => s.id === id)?.tracks;
    assert.deepEqual(tracks('mathematics'), ['science', 'arts', 'commercial'], 'everyone takes it');
    assert.deepEqual(tracks('physics'), ['science']);
    assert.ok(tracks('literature')?.includes('arts'));
    assert.ok(tracks('accounting')?.includes('commercial'));
    assert.ok(SUBJECTS.filter((s) => s.jamb).length >= 12);
    assert.equal(SUBJECTS.find((s) => s.id === 'socialstudies')?.jamb, false);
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

  it('gives junior classes the subjects their schools teach, and keeps the ids of the topics', () => {
    const subjectsOf = (stage: string) => new Set(seeds.filter((t) => t.level.startsWith(stage)).map((t) => t.subject));
    for (const id of SENIOR_ONLY) {
      assert.ok(!subjectsOf('jss').has(id), `${id} is not a junior subject`);
      for (const level of ['ss1', 'ss2', 'ss3']) assert.ok(seeds.filter((t) => t.subject === id && t.level === level).length >= 5, `${id} ${level}`);
    }
    assert.ok(subjectsOf('jss').has('basicscience') && !subjectsOf('ss').has('basicscience'));
    const name = (id: string) => TOPIC_NOTES.get(id)?.subjectName;
    assert.equal(name('biology.jss1.cells-the-basic-unit-of-life'), 'Basic Science');
    assert.equal(name('literature.jss1.what-is-literature'), 'English Language');
    assert.equal(name('government.jss1.rule-of-law'), 'Civic Education');
    assert.equal([...TOPIC_NOTES.values()].find((t) => t.id.startsWith('biology.ss1.'))?.subjectName, 'Biology');
    assert.ok(SUBJECTS.find((s) => s.id === 'basicscience')?.note, 'says what other schools call it');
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

  it('gives the notes of one topic', async () => {
    const s = await signedIn(w, 'student');
    const any = [...TOPIC_NOTES.keys()][0] ?? '';
    const known = await s.client.get(`/api/curriculum/topics/${any}`);
    assert.equal(known.status, 200);
    assert.ok((known.body['facts'] as unknown[]).length >= 4);
    assert.equal((await s.client.get('/api/curriculum/topics/nothing.jss1.here')).status, 404);
  });

  it('finds the topic a question is about', () => {
    const service = new CurriculumService(w.db);
    const top = (text: string) => service.search(text, null, 1)[0]?.notes.id ?? '';
    assert.match(top('explain photosynthesis to me'), /^biology\./);
    assert.match(top('what is ohms law'), /^physics\./);
    assert.match(top('how do I solve quadratic equations'), /^mathematics\./);
    assert.match(top('double entry bookkeeping'), /^(accounting|businessstudies)\./);
    assert.match(top('what caused the Nigerian civil war'), /^(history|government)\./);
    assert.match(top('photosyntesis'), /^biology\./, 'spelled wrongly');
    assert.equal(service.search('zzzz qqqq', null, 1).length, 0);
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
