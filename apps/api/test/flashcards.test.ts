import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { AiError } from '../src/platform/ai/anthropic.js';
import type { CardRequest, CardResult, CardWriter } from '../src/modules/flashcards/index.js';
import { Client, signedIn, startWorld, type TestWorld } from './helpers.js';

const NOTE = [
  'Photosynthesis is the process by which green plants make food using light energy.',
  'The stomata are tiny pores on the underside of a leaf that let gases in and out.',
  'Chlorophyll is the green pigment that absorbs sunlight.',
  'Water is absorbed by the roots and carried up to the leaves through the xylem.',
  'Plants release oxygen during the day, which animals need for respiration.',
].join('\n');

interface Deck { id: string; title: string; noteId: string | null; noteTitle: string | null; total: number; due: number; fresh: number }
interface Card { id: string; front: string; back: string; quote: string | null; origin: string; reps: number; intervalDays: number; dueAt: string | null }
interface Generated { deck: Deck | null; created: Card[]; dropped: number; duplicates: number; mode: string }
interface Study { cards: Array<{ id: string; front: string; back: string; quote: string | null; state: 'new' | 'due' }>; remaining: { due: number; fresh: number } }

const asBody = <T>(r: { body: Record<string, unknown> }): T => r.body as unknown as T;

async function note(client: Client, body = NOTE, title = 'Plants'): Promise<string> {
  const made = await client.post('/api/notes', { title, body });
  assert.equal(made.status, 201);
  return (made.body as { id: string }).id;
}

describe('flashcards (basic mode)', () => {
  let w: TestWorld;
  const start = Date.UTC(2026, 10, 12, 9, 0, 0);
  before(async () => {
    w = await startWorld();
    w.setNow(start);
  });
  after(async () => w.close());

  it('is for students only', async () => {
    const teacher = await signedIn(w, 'teacher');
    assert.equal((await teacher.client.get('/api/flashcards/decks')).status, 403);
    assert.equal((await teacher.client.post('/api/flashcards/generate', { noteId: '00000000-0000-4000-8000-000000000000' })).status, 403);
    assert.equal((await new Client(w.app).get('/api/flashcards/decks')).status, 401);
  });

  it('makes a deck from a note, every card quoting the note word for word', async () => {
    const { client } = await signedIn(w, 'student');
    const noteId = await note(client);
    const res = await client.post('/api/flashcards/generate', { noteId });
    assert.equal(res.status, 200);
    const out = asBody<Generated>(res);
    assert.equal(out.mode, 'basic');
    assert.equal(out.dropped, 0);
    assert.equal(out.created.length, 5);
    assert.equal(out.deck?.title, 'Plants');
    assert.equal(out.deck?.noteTitle, 'Plants');
    assert.equal(out.deck?.total, 5);
    assert.equal(out.deck?.fresh, 5);
    assert.equal(out.deck?.due, 0);
    const fronts = out.created.map((c) => c.front);
    assert.ok(fronts.includes('What is Photosynthesis?'));
    assert.ok(fronts.includes('What are the stomata?'));
    assert.ok(!fronts.includes('What is Water?'));
    const flat = NOTE.replace(/\s+/g, ' ').toLowerCase();
    for (const card of out.created) {
      assert.equal(card.origin, 'basic');
      assert.ok(card.quote && flat.includes(card.quote.toLowerCase()), `quote is in the note: ${String(card.quote)}`);
      assert.equal(card.dueAt, null, 'a new card has no due date yet');
    }
  });

  it('adds only new questions when the same note is used on the same deck again', async () => {
    const { client } = await signedIn(w, 'student');
    const noteId = await note(client);
    const first = asBody<Generated>(await client.post('/api/flashcards/generate', { noteId, count: 3 }));
    const deckId = first.deck?.id ?? '';
    assert.equal(first.created.length, 3);
    const again = asBody<Generated>(await client.post('/api/flashcards/generate', { noteId, count: 3, deckId }));
    assert.equal(again.created.length, 0, 'the same three questions are not added twice');
    assert.equal(again.duplicates, 3);
    assert.equal(again.deck?.total, 3);
    const more = asBody<Generated>(await client.post('/api/flashcards/generate', { noteId, count: 10, deckId }));
    assert.equal(more.created.length, 2, 'the two questions the deck lacked');
    assert.equal(more.deck?.total, 5);
  });

  it('lets the student steer the cards with a focus', async () => {
    const { client } = await signedIn(w, 'student');
    const noteId = await note(client);
    const out = asBody<Generated>(await client.post('/api/flashcards/generate', { noteId, count: 3, focus: 'oxygen' }));
    assert.ok(out.created.some((c) => c.quote?.includes('oxygen')));
  });

  it('refuses a note that is too short, an unknown note, and someone else’s note', async () => {
    const mine = await signedIn(w, 'student');
    const theirs = await signedIn(w, 'student');
    const short = await note(mine.client, 'Too short to use.', 'Short');
    const res = await mine.client.post('/api/flashcards/generate', { noteId: short });
    assert.equal(res.status, 422);
    assert.equal((await mine.client.post('/api/flashcards/generate', { noteId: '00000000-0000-4000-8000-000000000000' })).status, 404);
    const theirNote = await note(theirs.client);
    assert.equal((await mine.client.post('/api/flashcards/generate', { noteId: theirNote })).status, 404);
    assert.equal(asBody<{ decks: Deck[] }>(await mine.client.get('/api/flashcards/decks')).decks.length, 0, 'no empty deck is left behind');
  });

  it('refuses bad input and unknown fields', async () => {
    const { client } = await signedIn(w, 'student');
    const noteId = await note(client);
    for (const body of [{}, { noteId: 'nope' }, { noteId, count: 2 }, { noteId, count: 31 }, { noteId, count: 5.5 }, { noteId, focus: 'x'.repeat(201) }, { noteId, extra: true }, { noteId, deckId: 'nope' }]) {
      assert.equal((await client.post('/api/flashcards/generate', body)).status, 422, JSON.stringify(body));
    }
    assert.equal((await client.post('/api/flashcards/decks', { title: '' })).status, 422);
    assert.equal((await client.post('/api/flashcards/decks', { title: 'a', extra: 1 })).status, 422);
  });

  it('keeps a deck when its note is deleted, and shows it as made by hand', async () => {
    const { client } = await signedIn(w, 'student');
    const noteId = await note(client);
    const deckId = asBody<Generated>(await client.post('/api/flashcards/generate', { noteId })).deck?.id ?? '';
    assert.equal((await client.delete(`/api/notes/${noteId}`)).status, 200);
    const read = asBody<{ deck: Deck; cards: Card[] }>(await client.get(`/api/flashcards/decks/${deckId}`));
    assert.equal(read.deck.noteTitle, null);
    assert.equal(read.cards.length, 5);
  });

  it('manages decks and cards by hand', async () => {
    const { client } = await signedIn(w, 'student');
    const made = await client.post('/api/flashcards/decks', { title: '  Algebra  ' });
    assert.equal(made.status, 201);
    const deck = asBody<Deck>(made);
    assert.equal(deck.title, 'Algebra');
    assert.equal(deck.noteId, null);

    const card = await client.post(`/api/flashcards/decks/${deck.id}/cards`, { front: 'What is x in 2x = 8?', back: '4' });
    assert.equal(card.status, 201);
    const cardId = asBody<Card>(card).id;
    assert.equal(asBody<Card>(card).origin, 'you');
    assert.equal(asBody<Card>(card).quote, null);
    assert.equal((await client.post(`/api/flashcards/decks/${deck.id}/cards`, { front: '  what is X in 2x = 8?  ', back: 'four' })).status, 409, 'same question, whatever the case and spacing');

    const edited = await client.put(`/api/flashcards/cards/${cardId}`, { front: 'Solve 2x = 8', back: 'x = 4' });
    assert.equal(edited.status, 200);
    assert.equal(asBody<Card>(edited).front, 'Solve 2x = 8');
    const other = await client.post(`/api/flashcards/decks/${deck.id}/cards`, { front: 'Solve 3x = 9', back: 'x = 3' });
    assert.equal((await client.put(`/api/flashcards/cards/${asBody<Card>(other).id}`, { front: 'solve 2x = 8', back: 'z' })).status, 409);

    assert.equal(asBody<Deck>(await client.put(`/api/flashcards/decks/${deck.id}`, { title: 'Algebra 1' })).title, 'Algebra 1');
    assert.equal((await client.delete(`/api/flashcards/cards/${cardId}`)).status, 200);
    assert.equal(asBody<{ cards: Card[] }>(await client.get(`/api/flashcards/decks/${deck.id}`)).cards.length, 1);
    assert.equal((await client.delete(`/api/flashcards/decks/${deck.id}`)).status, 200);
    assert.equal((await client.get(`/api/flashcards/decks/${deck.id}`)).status, 404);
    const left = await w.db.first<{ n: number }>('SELECT count(*) AS n FROM flashcards WHERE deck_id = $1', [deck.id]);
    assert.equal(Number(left?.n), 0, 'deleting a deck deletes its cards');
  });

  it('keeps each student’s decks and cards to themselves', async () => {
    const a = await signedIn(w, 'student');
    const b = await signedIn(w, 'student');
    const deck = asBody<Deck>(await a.client.post('/api/flashcards/decks', { title: 'Private' }));
    const card = asBody<Card>(await a.client.post(`/api/flashcards/decks/${deck.id}/cards`, { front: 'Q one here', back: 'A' }));
    assert.equal(asBody<{ decks: Deck[] }>(await b.client.get('/api/flashcards/decks')).decks.length, 0);
    for (const attempt of [
      b.client.get(`/api/flashcards/decks/${deck.id}`),
      b.client.put(`/api/flashcards/decks/${deck.id}`, { title: 'x' }),
      b.client.delete(`/api/flashcards/decks/${deck.id}`),
      b.client.post(`/api/flashcards/decks/${deck.id}/cards`, { front: 'x', back: 'y' }),
      b.client.get(`/api/flashcards/decks/${deck.id}/study`),
      b.client.put(`/api/flashcards/cards/${card.id}`, { front: 'x', back: 'y' }),
      b.client.delete(`/api/flashcards/cards/${card.id}`),
      b.client.post(`/api/flashcards/cards/${card.id}/review`, { rating: 'good' }),
    ]) {
      assert.equal((await attempt).status, 404);
    }
    assert.equal((await a.client.get(`/api/flashcards/decks/${deck.id}`)).status, 200);
  });

  it('studies with spaced repetition: due cards first, a few new ones, one answer per card', async () => {
    w.setNow(start);
    const { client } = await signedIn(w, 'student');
    const deck = asBody<Deck>(await client.post('/api/flashcards/decks', { title: 'Study' }));
    for (let i = 1; i <= 14; i += 1) await client.post(`/api/flashcards/decks/${deck.id}/cards`, { front: `Question number ${String(i)}`, back: `Answer ${String(i)}` });

    let study = asBody<Study>(await client.get(`/api/flashcards/decks/${deck.id}/study`));
    assert.equal(study.cards.length, 10, 'at most ten new cards in a sitting');
    assert.ok(study.cards.every((c) => c.state === 'new'));
    assert.deepEqual(study.remaining, { due: 0, fresh: 14 });

    const [first, second, third] = study.cards;
    const good = await client.post(`/api/flashcards/cards/${first?.id ?? ''}/review`, { rating: 'good' });
    assert.equal(good.status, 200);
    assert.equal(asBody<{ intervalDays: number; dueAt: string }>(good).intervalDays, 1);
    assert.equal(asBody<{ dueAt: string }>(good).dueAt, new Date(start + 24 * 3600_000).toISOString());
    const again = await client.post(`/api/flashcards/cards/${second?.id ?? ''}/review`, { rating: 'again' });
    assert.equal(asBody<{ dueAt: string }>(again).dueAt, new Date(start + 10 * 60_000).toISOString());
    const easy = await client.post(`/api/flashcards/cards/${third?.id ?? ''}/review`, { rating: 'easy' });
    assert.equal(asBody<{ intervalDays: number }>(easy).intervalDays, 4);

    assert.equal((await client.post(`/api/flashcards/cards/${first?.id ?? ''}/review`, { rating: 'good' })).status, 409, 'answering twice in a row is refused');

    study = asBody<Study>(await client.get(`/api/flashcards/decks/${deck.id}/study`));
    assert.equal(study.cards.filter((c) => c.state === 'due').length, 0, 'nothing is due yet');
    assert.equal(study.cards.length, 10, 'new cards keep coming, ten at a time');

    w.setNow(start + 11 * 60_000);
    study = asBody<Study>(await client.get(`/api/flashcards/decks/${deck.id}/study`));
    assert.equal(study.cards[0]?.id, second?.id, 'the forgotten card is back first');
    assert.equal(study.cards[0]?.state, 'due');
    assert.deepEqual(study.remaining, { due: 1, fresh: 11 });
    const decks = asBody<{ decks: Deck[] }>(await client.get('/api/flashcards/decks')).decks;
    assert.deepEqual([decks[0]?.total, decks[0]?.due, decks[0]?.fresh], [14, 1, 11]);

    w.setNow(start + 2 * 24 * 3600_000);
    study = asBody<Study>(await client.get(`/api/flashcards/decks/${deck.id}/study`));
    assert.deepEqual(study.cards.filter((c) => c.state === 'due').map((c) => c.id), [second?.id, first?.id], 'oldest due date first');
    const next = await client.post(`/api/flashcards/cards/${first?.id ?? ''}/review`, { rating: 'good' });
    assert.equal(asBody<{ intervalDays: number }>(next).intervalDays, 3, 'second good answer: three days');
    const rows = await w.db.query<{ rating: string }>('SELECT rating FROM flashcard_reviews ORDER BY id');
    assert.ok(rows.length >= 4);
    w.setNow(start);
  });

  it('lets only one of two quick taps on the same card count', async () => {
    w.setNow(start);
    const { client } = await signedIn(w, 'student');
    const deck = asBody<Deck>(await client.post('/api/flashcards/decks', { title: 'Taps' }));
    const card = asBody<Card>(await client.post(`/api/flashcards/decks/${deck.id}/cards`, { front: 'Double tap me', back: 'Once' }));
    const results = await Promise.all([client.post(`/api/flashcards/cards/${card.id}/review`, { rating: 'good' }), client.post(`/api/flashcards/cards/${card.id}/review`, { rating: 'good' })]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const row = await w.db.first<{ reps: number }>('SELECT reps FROM flashcards WHERE id = $1', [card.id]);
    assert.equal(row?.reps, 1);
  });

  it('refuses a bad rating', async () => {
    const { client } = await signedIn(w, 'student');
    const deck = asBody<Deck>(await client.post('/api/flashcards/decks', { title: 'R' }));
    const card = asBody<Card>(await client.post(`/api/flashcards/decks/${deck.id}/cards`, { front: 'A question', back: 'An answer' }));
    for (const body of [{}, { rating: 'perfect' }, { rating: 3 }, { rating: 'good', extra: 1 }]) {
      assert.equal((await client.post(`/api/flashcards/cards/${card.id}/review`, body)).status, 422, JSON.stringify(body));
    }
    assert.equal((await client.get(`/api/flashcards/decks/${deck.id}/study?limit=0`)).status, 422);
    assert.equal((await client.get(`/api/flashcards/decks/${deck.id}/study?limit=51`)).status, 422);
  });

  it('stops at 50 decks and 500 cards per deck', async () => {
    const { client, id } = await signedIn(w, 'student');
    const now = new Date(start);
    for (let i = 0; i < 50; i += 1) await w.db.query('INSERT INTO flashcard_decks (user_id, title, created_at, updated_at) VALUES ($1, $2, $3, $3)', [id, `Deck ${String(i)}`, now]);
    const blocked = await client.post('/api/flashcards/decks', { title: 'One too many' });
    assert.equal(blocked.status, 409);
    const first = await w.db.first<{ id: string }>('SELECT id FROM flashcard_decks WHERE user_id = $1 LIMIT 1', [id]);
    await w.db.query(
      `INSERT INTO flashcards (deck_id, user_id, front, back, origin, front_key, due_at) SELECT $1, $2, 'Q ' || g, 'A', 'you', 'q ' || g, $3 FROM generate_series(1, 500) g`,
      [first?.id, id, now],
    );
    assert.equal((await client.post(`/api/flashcards/decks/${first?.id ?? ''}/cards`, { front: 'The 501st', back: 'no' })).status, 409);
    const noteId = await note(client);
    assert.equal((await client.post('/api/flashcards/generate', { noteId, deckId: first?.id })).status, 409);
    assert.equal((await client.post('/api/flashcards/generate', { noteId })).status, 409, 'a new deck would be the 51st');
  });

  it('slows down a student who generates too often', async () => {
    const { client } = await signedIn(w, 'student');
    const noteId = await note(client);
    const deckId = asBody<Generated>(await client.post('/api/flashcards/generate', { noteId })).deck?.id ?? '';
    let limited = 0;
    for (let i = 0; i < 11; i += 1) if ((await client.post('/api/flashcards/generate', { noteId, deckId })).status === 429) limited += 1;
    assert.ok(limited >= 1, 'the eleventh request within the hour is refused');
  });
});

/** A scripted writer standing in for a model, so every kind of bad answer can be tried without a network. */
class ScriptedWriter implements CardWriter {
  readonly name = 'scripted';
  readonly mode = 'ai' as const;
  readonly metered = true;
  calls = 0;
  next: () => Promise<CardResult> = () => Promise.resolve({ cards: [], inputTokens: 0, outputTokens: 0 });
  estimateInputTokens(): number {
    return 100;
  }
  write(_request: CardRequest, _signal: AbortSignal): Promise<CardResult> {
    this.calls += 1;
    return this.next();
  }
}

describe('flashcards (AI mode)', () => {
  const writer = new ScriptedWriter();
  let w: TestWorld;
  before(async () => {
    w = await startWorld({ FLASHCARDS_USER_DAILY_TOKENS: '5000', FLASHCARDS_MAX_OUTPUT_TOKENS: '1000' }, { cardWriter: writer });
  });
  after(async () => w.close());

  const reply = (cards: unknown[], inputTokens = 200, outputTokens = 100): void => {
    writer.next = () => Promise.resolve({ cards, inputTokens, outputTokens });
  };

  it('keeps only the cards whose quote is really in the note', async () => {
    const { client } = await signedIn(w, 'student');
    const noteId = await note(client);
    reply([
      { front: 'What does chlorophyll do?', back: 'It absorbs sunlight.', quote: 'Chlorophyll is the green pigment that absorbs sunlight.' },
      { front: 'What gas do plants release?', back: 'Oxygen, during the day.', quote: 'PLANTS release   oxygen during the day,\nwhich animals need for respiration.' },
      { front: 'What do plants need to grow?', back: 'Carbon dioxide and water.', quote: 'Plants need carbon dioxide and water to grow well.' },
      { front: 'What is a leaf?', back: 'Plants', quote: 'leaf' },
      { front: 'What is the xylem for?', back: 'Mitochondria produce adenosine triphosphate through phosphorylation.', quote: 'Water is absorbed by the roots and carried up to the leaves through the xylem.' },
      { front: 'Missing quote', back: 'x' },
      'not even an object',
      null,
    ]);
    const res = await client.post('/api/flashcards/generate', { noteId });
    assert.equal(res.status, 200);
    const out = asBody<Generated>(res);
    assert.equal(out.mode, 'ai');
    assert.equal(out.created.length, 2);
    assert.equal(out.dropped, 6);
    assert.deepEqual(out.created.map((c) => c.origin), ['ai', 'ai']);
    assert.equal(out.deck?.total, 2);
  });

  it('keeps cards in the writer’s words when they are the same question twice only once', async () => {
    const { client } = await signedIn(w, 'student');
    const noteId = await note(client);
    const card = { front: 'What does chlorophyll do?', back: 'It absorbs sunlight.', quote: 'Chlorophyll is the green pigment that absorbs sunlight.' };
    reply([card, { ...card, front: ' what DOES chlorophyll do? ' }]);
    const out = asBody<Generated>(await client.post('/api/flashcards/generate', { noteId }));
    assert.equal(out.created.length, 1);
    assert.equal(out.duplicates, 1);
  });

  it('makes no deck when nothing survives the check', async () => {
    const { client } = await signedIn(w, 'student');
    const noteId = await note(client);
    reply([{ front: 'Invented?', back: 'Yes, invented.', quote: 'This sentence is not anywhere in the note at all.' }]);
    const out = asBody<Generated>(await client.post('/api/flashcards/generate', { noteId }));
    assert.equal(out.deck, null);
    assert.equal(out.created.length, 0);
    assert.equal(out.dropped, 1);
    assert.equal(asBody<{ decks: Deck[] }>(await client.get('/api/flashcards/decks')).decks.length, 0);
  });

  it('never keeps more than was asked for', async () => {
    const { client } = await signedIn(w, 'student');
    const noteId = await note(client);
    const sentences = NOTE.split('\n');
    reply(sentences.map((quote, i) => ({ front: `Question ${String(i)} about the plants`, back: quote, quote })));
    const out = asBody<Generated>(await client.post('/api/flashcards/generate', { noteId, count: 3 }));
    assert.equal(out.created.length, 3);
  });

  it('answers 503 when the model fails, and charges only what was used', async () => {
    const { client, id } = await signedIn(w, 'student');
    const noteId = await note(client);
    writer.next = () => Promise.reject(new AiError('upstream exploded', false));
    const res = await client.post('/api/flashcards/generate', { noteId });
    assert.equal(res.status, 503);
    assert.doesNotMatch(JSON.stringify(res.body), /exploded/, 'the cause is not shown to the student');
    const used = await w.db.first<{ tokens: number }>('SELECT tokens FROM flashcards_usage WHERE scope = $1', [`user:${id}`]);
    assert.equal(Number(used?.tokens ?? 0), 0, 'a call that never reached the model costs nothing');
  });

  it('stops a student whose daily allowance is spent', async () => {
    const { client } = await signedIn(w, 'student');
    const noteId = await note(client);
    reply([], 2000, 1000);
    assert.equal((await client.post('/api/flashcards/generate', { noteId })).status, 200);
    assert.equal((await client.post('/api/flashcards/generate', { noteId })).status, 200);
    const calls = writer.calls;
    const blocked = await client.post('/api/flashcards/generate', { noteId });
    assert.equal(blocked.status, 429);
    assert.equal(writer.calls, calls, 'the writer is not called once the allowance is spent');
  });
});
