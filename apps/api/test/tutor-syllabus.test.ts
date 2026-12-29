import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { TOPIC_NOTES } from '../src/modules/curriculum/data.js';
import { TopicSearch } from '../src/modules/curriculum/search.js';
import { generated } from '../src/modules/quizzes/generators.js';
import { nameOf, teach, type TopicLibrary } from '../src/modules/tutor/library.js';
import { OfflineModel } from '../src/modules/tutor/offline-model.js';
import { plainText } from '../src/modules/tutor/service.js';
import { blockSchema, followUpSchema, LESSON_KINDS, LIMITS } from '../src/modules/tutor/types.js';
import type { ApproachKind, Block, FollowUp, HistoryEntry, TopicId } from '../src/modules/tutor/types.js';
import type { Level } from '../src/platform/levels.js';
import { ask, signedIn, startWorld, type TestWorld } from './helpers.js';

const topics = [...TOPIC_NOTES.values()];
const searcher = new TopicSearch(topics);
const problems = generated();
const library: TopicLibrary = {
  search: (text, level, limit) => searcher.find(text, level, limit),
  terms: (text) => searcher.terms(text),
  notes: (id) => TOPIC_NOTES.get(id) ?? null,
  all: () => topics,
  examples: async (id) => problems.filter((p) => p.topicId === id).map((p) => ({ prompt: p.prompt, answer: p.options[0], explanation: p.explanation })),
};
const never = new AbortController().signal;

interface Turn { kind: ApproachKind; topic: TopicId | null; text: string; blocks: Block[]; followUps: FollowUp[] }

async function converse(messages: string[], level: Level = 'ss2'): Promise<Turn[]> {
  const model = new OfflineModel(library);
  const history: HistoryEntry[] = [];
  const turns: Turn[] = [];
  for (const message of messages) {
    const turn: Turn = { kind: 'info', topic: null, text: '', blocks: [], followUps: [] };
    for await (const e of model.reply({ history, message, maxOutputTokens: 100, level }, never)) {
      if (e.type === 'block') turn.blocks.push(e.block);
      if (e.type === 'followups') turn.followUps = e.items;
      if (e.type === 'meta') Object.assign(turn, { topic: e.topic, kind: e.kind });
    }
    turn.text = plainText(turn.blocks);
    history.push({ role: 'student', text: message, kind: null, topic: null }, { role: 'tutor', text: turn.text, kind: turn.kind, topic: turn.topic });
    turns.push(turn);
  }
  return turns;
}

describe('the built-in tutor and the whole syllabus', () => {
  it('finds the topic when a style is asked for in the same breath, as the page suggests', async () => {
    const cases: [string, Level, TopicId, ApproachKind][] = [
      ["Explain osmosis like I'm five", 'ss2', 'biology.ss1.cell-structure-and-function', 'eli5'],
      ['Explain quadratic equations', 'ss2', 'mathematics.ss1.quadratic-equations-and-graphs', 'standard'],
      ['Teach me about inflation', 'ss2', 'economics.ss3.inflation', 'standard'],
      ['Give me a practice problem on projectile motion', 'ss2', 'physics.ss2.projectile-motion', 'info'],
      ['Explain how to add fractions', 'jss1', 'mathematics.jss1.fractions', 'standard'],
      ["Explain photosynthesis like I'm five", 'jss1', 'biology.jss3.photosynthesis', 'eli5'],
      ['Give me a fractions practice problem', 'jss1', 'mathematics.jss1.fractions', 'info'],
    ];
    for (const [message, level, topic, kind] of cases) {
      const [turn] = await converse([message], level);
      assert.ok(turn);
      if (topic.includes('photosynthesis')) assert.match(turn.topic ?? '', /photosynthesis|plant|nutrition/, message);
      else assert.equal(turn.topic, topic, message);
      assert.equal(turn.kind, kind, message);
    }
    const [practice] = await converse(['Give me a fractions practice problem'], 'jss1');
    assert.match(practice?.text ?? '', /Try this one|paper/);
  });
  it('sends choosing between streams to My path, but not a history question that names one', async () => {
    const [choice] = await converse(['How do I choose between Science, Arts and Commercial?'], 'jss3');
    assert.match(choice?.text ?? '', /My path/);
    const [other] = await converse(['Explain Nok art and Ife art'], 'ss2');
    assert.doesNotMatch(other?.text ?? '', /My path/);
  });
  it('teaches every topic in every style, inside the limits of the page', async () => {
    for (const topic of topics) {
      const examples = await library.examples(topic.id);
      for (const kind of [...LESSON_KINDS, 'diagnose'] as const) {
        for (const turn of [0, 1]) {
          const lesson = teach(library, topic, kind, examples, turn);
          assert.ok(lesson.blocks.length > 0 && lesson.followUps.length > 0 && lesson.followUps.length <= LIMITS.followUps, `${topic.id}/${kind}`);
          for (const b of lesson.blocks) assert.ok(blockSchema.safeParse(b).success, `${topic.id}/${kind}: ${JSON.stringify(b).slice(0, 100)}`);
          for (const f of lesson.followUps) assert.ok(followUpSchema.safeParse(f).success, `${topic.id}/${kind}`);
        }
      }
    }
  });

  it('finds every topic when it is asked for by name', async () => {
    const model = new OfflineModel(library);
    const wrong: string[] = [];
    for (const topic of topics) {
      for await (const e of model.reply({ history: [], message: `Explain ${nameOf(topic)}`, maxOutputTokens: 100, level: 'jss1' }, never)) {
        if (e.type === 'meta' && e.topic !== topic.id && !['chain-rule', 'integration', 'matrices'].includes(e.topic ?? '')) wrong.push(`${topic.id} -> ${e.topic ?? 'nothing'}`);
      }
    }
    assert.deepEqual(wrong, []);
  });

  it('answers a direct question first, then puts it in its topic', async () => {
    const [osmosis, noun] = await converse(['what is osmosis?', 'what is a noun']);
    assert.match(osmosis?.topic ?? '', /^biology\./);
    assert.equal(osmosis?.blocks[0]?.type, 'callout');
    assert.match(osmosis?.text ?? '', /^Osmosis: /);
    assert.match(noun?.topic ?? '', /^english\./);
  });

  it('keeps to the topic, and changes style each time the student is lost', async () => {
    const turns = await converse(['explain photosyntesis', "I don't understand", "I still don't understand", 'huh?', 'I am lost', 'explain the second step', 'now teach me ohms law']);
    assert.deepEqual(turns.slice(0, 5).map((t) => t.kind), ['standard', 'angle', 'worked', 'eli5', 'diagnose']);
    assert.ok(turns.slice(0, 6).every((t) => t.topic === turns[0]?.topic), turns.map((t) => t.topic).join());
    assert.match(turns[6]?.topic ?? '', /^physics\./);
  });

  it('gives a different worked example each time', async () => {
    const turns = await converse(['explain quadratic equations', 'show me an example', 'another example', 'another example']);
    assert.ok(turns.every((t) => t.topic === turns[0]?.topic));
    assert.equal(new Set(turns.slice(1).map((t) => t.text)).size, 3);
  });

  it('follows its own buttons', async () => {
    const [first] = await converse(['explain demand']);
    assert.ok(first);
    for (const f of first.followUps) {
      const [, next] = await converse(['explain demand', f.prompt]);
      assert.ok(next?.topic, f.prompt);
      if (!f.label.startsWith('Next')) assert.equal(next.topic, first.topic, f.prompt);
    }
  });

  it('asks instead of guessing, and never says it knows only a few topics', async () => {
    const [joke, france] = await converse(['tell me a joke', 'what is the capital of france']);
    assert.equal(joke?.kind, 'info');
    assert.match(joke?.text ?? '', /JSS 1 to SS 3/);
    assert.equal(france?.kind, 'info');
    assert.ok((france?.followUps.length ?? 0) > 0);
    assert.doesNotMatch(`${joke?.text} ${france?.text}`, /four topics|only know/);
  });

  it('sends questions about streams, courses and JAMB to My path', async () => {
    for (const q of ['should I go to science or art?', 'which course should I study in the university', 'what are the best jamb subjects for medicine']) {
      const [t] = await converse([q]);
      assert.match(t?.text ?? '', /My path/, q);
    }
    const [t] = await converse(['explain the course of a river']);
    assert.doesNotMatch(t?.text ?? '', /My path/);
  });
});

describe('the tutor in the running app', () => {
  let w: TestWorld;
  before(async () => {
    w = await startWorld();
    await w.platform.loadQuestionBank();
  });
  after(async () => w.close());

  it('uses the number problems of the question bank as examples, and remembers the topic', async () => {
    const { client } = await signedIn(w, 'student');
    const convo = 'e'.repeat(32);
    assert.deepEqual((await client.get('/api/tutor')).body, { photos: false, ai: false });
    await ask(w, client, 'explain simple and compound interest', convo);
    const res = await ask(w, client, 'show me an example', convo);
    const labels = res.events.flatMap((e) => (e['type'] === 'block' ? [(e['block'] as { label?: string }).label] : []));
    assert.ok(labels.includes('Question') && labels.includes('Answer'), JSON.stringify(res.events).slice(0, 300));
  });

  it('explains a wrong answer from any subject, up to question 60', async () => {
    const { client } = await signedIn(w, 'student');
    const start = await client.post('/api/quizzes', { subject: 'Economics', scope: 'stage', length: 60 });
    const quizId = String(start.body['quizId']);
    let q = start.body['question'] as { id: string; options: { id: string; text: string }[] };
    let position = 0;
    for (;;) {
      position += 1;
      const right = (await w.db.first<{ options: string[] }>('SELECT options FROM questions WHERE id = $1', [q.id]))?.options[0];
      const wrong = q.options.find((o) => o.text !== right)?.id;
      const res = await client.post(`/api/quizzes/${quizId}/answer`, { questionId: q.id, optionId: wrong, ms: 5000 });
      if (!res.body['next']) break;
      q = res.body['next'] as typeof q;
    }
    assert.equal(position, 60);
    const res = await ask(w, client, 'Why was my answer wrong?', 'f'.repeat(32), { quizId, position: 60 });
    assert.equal(res.status, 200);
    const chips = res.events.find((e) => e['type'] === 'followups')?.['items'] as { prompt: string }[];
    assert.match(chips[0]?.prompt ?? '', /Economics/);
  });
});
