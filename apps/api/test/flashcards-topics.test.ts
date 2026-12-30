import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { AiError } from '../src/platform/ai/anthropic.js';
import type { CardRequest, CardResult, CardWriter } from '../src/modules/flashcards/index.js';
import { mistakeCard } from '../src/modules/flashcards/syllabus.js';
import { signedIn, startWorld, type Client, type TestWorld } from './helpers.js';

interface Card { front: string; back: string; quote: string | null; origin: string }
interface Made { deck: { id: string; title: string; topicId: string | null; topicOf: string | null; fromMistakes: boolean; total: number } | null; created: Card[]; mode: string }
interface Suggestion { kind: string; topicId: string | null; title: string; subject: string | null; why: string }
const CELLS = 'biology.ss1.cell-structure-and-function';

const make = async (c: Client, body: unknown): Promise<Made> => {
  const res = await c.post('/api/flashcards/generate', body);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body as unknown as Made;
};
const suggested = async (c: Client): Promise<Suggestion[]> => (await c.get('/api/flashcards/suggestions')).body['suggestions'] as Suggestion[];
async function student(w: TestWorld, level: string): Promise<Client> {
  const { client } = await signedIn(w, 'student');
  assert.equal((await client.put('/api/me/level', { level })).status, 204);
  return client;
}

describe('flashcards from the syllabus', () => {
  let w: TestWorld;
  let topic = '';
  before(async () => {
    w = await startWorld();
    await w.platform.loadQuestionBank();
    topic = (await w.db.first<{ id: string }>(`SELECT id FROM topics WHERE subject = 'Biology' AND level = 'ss1' ORDER BY position LIMIT 1`))?.id ?? '';
  });
  after(async () => w.close());

  it('makes a deck from a topic, and only new cards when asked for more', async () => {
    const c = await student(w, 'ss1');
    const first = await make(c, { topicId: topic, count: 5, difficulty: 'easy' });
    assert.equal(first.created.length, 5);
    assert.deepEqual([first.deck?.topicId, first.deck?.topicOf, first.deck?.fromMistakes], [topic, 'Biology, SS 1', false]);
    assert.ok(first.created.every((x) => x.origin === 'topic' && x.quote === null));
    const more = await make(c, { topicId: topic, count: 5, difficulty: 'easy', deckId: first.deck?.id });
    assert.ok(more.created.length > 0);
    assert.equal(more.created.filter((x) => first.created.some((y) => y.front === x.front)).length, 0);
    assert.equal(more.deck?.id, first.deck?.id);
  });

  it('asks for the word itself when the cards should be hard', async () => {
    const c = await student(w, 'ss1');
    const easy = await make(c, { topicId: topic, count: 3, difficulty: 'easy' });
    const hard = await make(c, { topicId: topic, count: 3, difficulty: 'hard' });
    assert.ok(easy.created.every((x) => x.front.includes('mean?')));
    assert.ok(hard.created.every((x) => x.front.includes('what is this called?')));
  });

  it('needs exactly one source, and a real topic', async () => {
    const c = await student(w, 'ss1');
    assert.equal((await c.post('/api/flashcards/generate', {})).status, 422);
    assert.equal((await c.post('/api/flashcards/generate', { topicId: topic, mistakes: true })).status, 422);
    assert.equal((await c.post('/api/flashcards/generate', { topicId: 'biology.ss1.nothing' })).status, 404);
  });

  it('suggests topics from different subjects, and not one that has a deck', async () => {
    const c = await student(w, 'jss2');
    const list = await suggested(c);
    assert.equal(list.length, 6);
    assert.ok(new Set(list.map((s) => s.subject)).size >= 4);
    assert.ok(list.every((s) => s.kind === 'topic' && s.why.includes('JSS 2')));
    await make(c, { topicId: list[0]?.topicId });
    assert.ok(!(await suggested(c)).some((s) => s.topicId === list[0]?.topicId));
  });

  it('turns wrong answers into one deck, which grows', async () => {
    const c = await student(w, 'ss1');
    assert.equal((await make(c, { mistakes: true })).deck, null);
    type Q = { id: string; options: { id: string; text: string }[] };
    const answerWrong = async (): Promise<void> => {
      const quiz = (await c.post('/api/quizzes', { topicId: topic, length: 5 })).body as unknown as { quizId: string; question: Q };
      let q: Q | null = quiz.question;
      while (q) {
        const right = (await w.db.first<{ r: string }>('SELECT options->>0 AS r FROM questions WHERE id = $1', [q.id]))?.r;
        const res = await c.post(`/api/quizzes/${quiz.quizId}/answer`, { questionId: q.id, optionId: q.options.find((o) => o.text !== right)?.id, ms: 1000 });
        assert.equal(res.status, 200);
        q = res.body['next'] as Q | null;
      }
    };
    await answerWrong();
    const list = await suggested(c);
    assert.equal(list[0]?.kind, 'mistakes');
    assert.equal(list[1]?.topicId, topic);
    assert.match(list[1]?.why ?? '', /0 of 5/);
    const first = await make(c, { mistakes: true, count: 30 });
    assert.ok(first.created.length > 0);
    assert.ok(first.created.every((x) => x.origin === 'mistake'));
    assert.notEqual((await suggested(c))[0]?.kind, 'mistakes');
    await answerWrong();
    const second = await make(c, { mistakes: true, count: 30 });
    assert.equal(second.deck?.id, first.deck?.id);
    assert.equal(second.deck?.total, first.created.length + second.created.length);
  });

  it('leaves out questions that need their list of answers', () => {
    const m = { topicId: 't', topic: 'Cells', yourAnswer: 'x', correctAnswer: 'Nucleus', explanation: 'It holds the DNA.' };
    assert.equal(mistakeCard({ ...m, prompt: 'Cells: which of these pairs is NOT correct?' }), null);
    assert.equal(mistakeCard({ ...m, prompt: 'Which of the following is a cell part?' }), null);
    assert.deepEqual(mistakeCard({ ...m, prompt: 'Which of these matches the description: "The control centre"?' }), { front: 'Cells: what is this called? “The control centre”', back: 'Nucleus' });
    assert.deepEqual(mistakeCard({ ...m, prompt: 'Cells: what is being described? "The control centre"' }), { front: 'Cells: what is this called? “The control centre”', back: 'Nucleus' });
    assert.deepEqual(mistakeCard({ ...m, prompt: 'Cells: what is true of "Nucleus"?', correctAnswer: 'The control centre' }), { front: 'Cells: what does “Nucleus” mean?', back: 'The control centre.' });
    assert.deepEqual(mistakeCard({ ...m, prompt: 'What part controls the cell?' }), { front: 'What part controls the cell?', back: 'Nucleus. Why: It holds the DNA.' });
  });
});

describe('flashcards from the syllabus with AI', () => {
  class Writer implements CardWriter {
    readonly name = 'scripted';
    readonly mode = 'ai' as const;
    readonly metered = true;
    seen: CardRequest | null = null;
    next: (r: CardRequest) => Promise<CardResult> = () => Promise.reject(new AiError('down', true));
    estimateInputTokens = (): number => 100;
    write(request: CardRequest): Promise<CardResult> {
      this.seen = request;
      return this.next(request);
    }
  }
  const writer = new Writer();
  let w: TestWorld;
  before(async () => {
    w = await startWorld({}, { cardWriter: writer });
  });
  after(async () => w.close());

  it('keeps only cards the syllabus notes support, and falls back to the notes when the model is down', async () => {
    const c = await student(w, 'ss1');
    const down = await make(c, { topicId: CELLS, count: 4 });
    assert.deepEqual([down.mode, down.created.length], ['basic', 4]);
    writer.next = (r) => {
      const quote = r.body.split('\n')[1] ?? '';
      return Promise.resolve({ cards: [{ front: 'A good question?', back: quote, quote }, { front: 'Made up?', back: 'Nonsense', quote: 'This line is nowhere in the notes at all.' }], inputTokens: 10, outputTokens: 10 });
    };
    const up = await make(c, { topicId: CELLS, count: 4, difficulty: 'hard', focus: 'light' });
    assert.deepEqual([up.mode, up.created.map((x) => [x.front, x.origin, x.quote])], ['ai', [['A good question?', 'ai', null]]]);
    assert.deepEqual([writer.seen?.difficulty, writer.seen?.focus], ['hard', 'light']);
  });
});
