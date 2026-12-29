import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { check } from '../src/modules/community/safety.js';
import type { Level } from '../src/platform/levels.js';
import { Client, PASSWORD, signedIn, startWorld, uniqueEmail, type TestWorld } from './helpers.js';

type Body = Record<string, unknown>;
interface Post extends Body { id: string; title: string; status: string; helpful: number; solved: boolean; answers: number; author: { name: string; level: string | null; teacher: boolean; me: boolean } }

describe('what may be written', () => {
  const no = ['Call me on 08031234567', '0803 123 4567', '0803-123-4567 thanks', '+234 803 123 4567', '2348031234567', '\u200b0803\u200b1234567', '０８０３１２３４５６７', '+44 7700 900123', 'ada@gmail.com', 'ada (at) gmail (dot) com', 'see https://x.test', 'www.x.test', 'go to t.me/ada', 'wa.me/234', 'notes at studyhub.com', 'I am @ada_obi', 'add me on WhatsApp', 'my snapchat is adaaa', 'text me on telegram', 'dm me', 'send me your number', 'meet me behind the lab', 'what the fuck', 'you b1tch', 'send nudes'];
  const yes = ['How do I solve 2x + 3 = 11?', 'cos 30 = 0.8660254037 and sin 30 = 0.5', '1234567890 + 9876543210', 'Friction retards motion; the body is uniformly retarded.', 'This question beats me', 'Forces are balanced.Net force is zero', 'The cell.Live cells need water', 'e.g. NaCl, i.e. salt', 'Email is typed at a keyboard @ 5 naira', 'The breast, testis and penis are organs. Sexual reproduction needs gametes.', 'Assassins and Scunthorpe pass the class', 'If your number is even, halve it. Find me the number of moles.', 'WhatsApp is a form of social media. Discuss.', 'Add up each number and follow the pattern', 'Romeo is ready to die for Juliet', 'In 1914 0 countries had 7 members', 'Cut the stem. Kill the bacteria.'];
  const hold = ['I want to die', 'i dont know, I just want to end it all', 'I will kill myself', 'my uncle touches me', 'He beats me every night', 'I want to die, call me 08031234567', 'I’m suicidal'];
  for (const text of no) it(`refuses: ${JSON.stringify(text)}`, () => assert.equal(check(text).ok, false));
  for (const text of yes) it(`allows: ${JSON.stringify(text)}`, () => assert.equal(check(text).ok, true));
  for (const text of hold) it(`holds for an admin: ${JSON.stringify(text)}`, () => assert.equal(check(text).ok, 'hold'));
});

describe('community', () => {
  let w: TestWorld;
  before(async () => {
    w = await startWorld();
    await w.platform.loadQuestionBank();
  });
  after(() => w.close());

  const student = async (name: string, level: Level = 'ss2') => {
    const email = uniqueEmail('c');
    const user = await w.platform.auth.createUser({ email, name, role: 'student', password: PASSWORD, level });
    const client = new Client(w.app, `10.9.${String(Math.floor(Math.random() * 250))}.${String(Math.floor(Math.random() * 250))}`);
    assert.equal((await client.post('/api/auth/login', { email, password: PASSWORD, remember: false })).status, 200);
    await client.post('/api/community/agree');
    return { client, id: user.id };
  };
  const ask = async (c: Client, title = 'How do I balance this equation?', body = '') => {
    const res = await c.post('/api/community/posts', { kind: 'question', subject: 'Chemistry', title, body });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return String(res.body['id']);
  };
  const reply = async (c: Client, post: string, body = 'Count the atoms on each side.') => {
    const res = await c.post(`/api/community/posts/${post}/answers`, { body });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return String(res.body['id']);
  };
  const feed = async (c: Client, query = '') => (await c.get(`/api/community/posts${query}`)).body as { posts: Post[]; next: number | null };
  const open = async (c: Client, id: string) => (await c.get(`/api/community/posts/${id}`)) as unknown as { status: number; body: { post: Post & { cards: unknown[] }; answers: Array<{ id: string; accepted: boolean; helpful: number; author: Post['author'] }>; challenge: { results: Array<{ name: string; correct: number; total: number }>; mine: Body | null; started: boolean } | null } };
  /** Answers a quiz to the end; `right` questions correctly. */
  const play = async (c: Client, quizId: string, right: number) => {
    let quiz = (await c.get('/api/quizzes/current')).body['quiz'] as { quizId: string; total: number; question: { id: string; options: Array<{ id: string }> } };
    assert.equal(quiz.quizId, quizId);
    for (let i = 0; i < quiz.total; i++) {
      const row = await w.db.first<{ current_order: number[] }>('SELECT current_order FROM quiz_attempts WHERE id = $1', [quizId]);
      const at = row?.current_order.indexOf(0) ?? 0;
      const option = quiz.question.options[i < right ? at : (at + 1) % quiz.question.options.length];
      const res = await c.post(`/api/quizzes/${quizId}/answer`, { questionId: quiz.question.id, optionId: option?.id, ms: 1000 });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      quiz = { ...quiz, question: (res.body['next'] ?? quiz.question) as typeof quiz.question };
    }
  };

  it('needs the rules to be accepted before writing, not before reading', async () => {
    const { client } = await signedIn(w, 'student');
    assert.equal((await client.get('/api/community')).body['agreed'], false);
    assert.equal((await client.get('/api/community/posts')).status, 200);
    const post = { kind: 'question', subject: 'Chemistry', title: 'What is a mole?' };
    assert.equal((await client.post('/api/community/posts', post)).status, 409);
    await client.post('/api/community/agree');
    assert.equal((await client.post('/api/community/posts', post)).status, 201);
  });

  it('shows a first name and a class, and never an id, a surname or an address', async () => {
    const ada = await student('Ada Okonkwo-Secret', 'ss1');
    const bola = await student('Bola Hidden');
    const post = await ask(ada.client);
    await reply(bola.client, post);
    const seen = await open(bola.client, post);
    assert.deepEqual(seen.body.post.author, { name: 'Ada', level: 'ss1', teacher: false, me: false });
    assert.equal(seen.body.answers[0]?.author.me, true);
    for (const text of [JSON.stringify(seen.body), JSON.stringify(await feed(bola.client)), JSON.stringify((await bola.client.get('/api/community')).body)]) {
      for (const secret of [ada.id, bola.id, 'Okonkwo', 'Hidden', '@school.test']) assert.ok(!text.includes(secret), secret);
    }
  });

  it('refuses contact details everywhere someone can write or share', async () => {
    const { client } = await student('Chi');
    assert.equal((await client.post('/api/community/posts', { kind: 'question', subject: 'Chemistry', title: 'Study group?', body: 'My number: 0803 123 4567' })).status, 422);
    const post = await ask(client);
    assert.equal((await client.post(`/api/community/posts/${post}/answers`, { body: 'add me on whatsapp' })).status, 422);
    const note = await client.post('/api/notes', { title: 'Atoms', body: 'Atoms are small. Write to ada@gmail.com for more.' });
    assert.equal((await client.post('/api/community/posts', { kind: 'note', subject: 'Chemistry', noteId: note.body['id'] })).status, 422);
    const deck = await client.post('/api/flashcards/decks', { title: 'Cards' });
    for (const back of ['one', 'two', 'call 08031234567']) await client.post(`/api/flashcards/decks/${String(deck.body['id'])}/cards`, { front: `Q ${back}`, back });
    assert.equal((await client.post('/api/community/posts', { kind: 'deck', subject: 'Chemistry', deckId: deck.body['id'] })).status, 422);
  });

  it('keeps a cry for help off the page, answers kindly and writes to the admins', async () => {
    const admin = await signedIn(w, 'admin');
    const { client } = await student('Dayo');
    const other = await student('Efe');
    const res = await client.post('/api/community/posts', { kind: 'question', subject: 'Chemistry', title: 'I cannot do this', body: 'I just want to die' });
    assert.equal(res.body['held'], true);
    assert.match(String(res.body['message']), /112/);
    assert.ok(!(await feed(other.client)).posts.some((p) => p.title === 'I cannot do this'));
    await w.runner.drain();
    const mail = w.mail.sent.filter((m) => m.to === admin.email && /Urgent/.test(m.subject));
    assert.equal(mail.length, 1);
    assert.ok(!/Dayo|die/.test(mail[0]?.text ?? ''), 'the e-mail names nobody');
    const queue = (await admin.client.get('/api/admin/community')).body['items'] as Array<Body>;
    assert.deepEqual([queue[0]?.['unsafe'], queue[0]?.['status'], queue[0]?.['author']], [true, 'held', 'Dayo']);
  });

  it('counts help once each, never your own, and lets the asker choose an answer', async () => {
    const [asker, helper, third] = [await student('Femi'), await student('Gozie'), await student('Hauwa')];
    const post = await ask(asker.client);
    const answer = await reply(helper.client, post);
    const mine = await reply(asker.client, post, 'Found it, thanks');
    const vote = (c: Client, id: string) => c.post('/api/community/helpful', { type: 'answer', id });
    assert.deepEqual((await vote(third.client, answer)).body, { voted: true, helpful: 1 });
    assert.deepEqual((await vote(third.client, answer)).body, { voted: false, helpful: 0 });
    await vote(third.client, answer);
    assert.equal((await vote(helper.client, answer)).status, 409);
    assert.equal((await helper.client.post(`/api/community/answers/${answer}/accept`)).status, 404, 'only the asker');
    assert.equal((await asker.client.post(`/api/community/answers/${mine}/accept`)).status, 409);
    assert.deepEqual((await asker.client.post(`/api/community/answers/${answer}/accept`)).body, { accepted: true });
    const seen = await open(third.client, post);
    assert.deepEqual([seen.body.post.solved, seen.body.answers[0]?.id, seen.body.answers[0]?.accepted], [true, answer, true]);
    const helpers = (await third.client.get('/api/community')).body['helpers'] as Array<Body>;
    assert.deepEqual([helpers[0]?.['name'], helpers[0]?.['points']], ['Gozie', 4]);
  });

  it('shares a copy of a note or deck that others can save as their own', async () => {
    const [from, to] = [await student('Ife'), await student('Jide')];
    const note = await from.client.post('/api/notes', { title: 'Osmosis', body: 'Water moves through a membrane.' });
    const shared = String((await from.client.post('/api/community/posts', { kind: 'note', subject: 'Biology', noteId: note.body['id'] })).body['id']);
    await from.client.put(`/api/notes/${String(note.body['id'])}`, { title: 'Osmosis', body: 'Private thoughts added later.' });
    assert.equal((await open(to.client, shared)).body.post['body'], 'Water moves through a membrane.');
    const saved = await to.client.post(`/api/community/posts/${shared}/save`);
    assert.equal((await to.client.get(`/api/notes/${String(saved.body['id'])}`)).body['body'], 'Water moves through a membrane.');
    assert.equal((await to.client.post('/api/community/posts', { kind: 'note', subject: 'Biology', noteId: note.body['id'] })).status, 404, 'not their note');

    const deck = await from.client.post('/api/flashcards/decks', { title: 'Cells' });
    const add = (n: number) => from.client.post(`/api/flashcards/decks/${String(deck.body['id'])}/cards`, { front: `Question ${String(n)}`, back: `Answer ${String(n)}` });
    await add(1);
    const share = () => from.client.post('/api/community/posts', { kind: 'deck', subject: 'Biology', deckId: deck.body['id'] });
    assert.equal((await share()).status, 422, 'too few cards');
    await add(2);
    await add(3);
    const post = String((await share()).body['id']);
    assert.equal((await open(to.client, post)).body.post.cards.length, 3);
    const copy = await to.client.post(`/api/community/posts/${post}/save`);
    assert.equal(((await to.client.get(`/api/flashcards/decks/${String(copy.body['id'])}`)).body['cards'] as unknown[]).length, 3);
  });

  it('runs a challenge on real quiz results, one go each', async () => {
    const [from, to] = [await student('Kemi'), await student('Lola')];
    const topic = await w.db.first<{ id: string }>(`SELECT id FROM topics WHERE subject = 'Biology' AND level = 'ss2' LIMIT 1`);
    const quiz = String((await from.client.post('/api/quizzes', { topicId: topic?.id, length: 5 })).body['quizId']);
    assert.equal((await from.client.post('/api/community/posts', { kind: 'challenge', quizId: quiz })).status, 404, 'not finished yet');
    await play(from.client, quiz, 3);
    const offers = (await from.client.get('/api/community/challengeable')).body['quizzes'] as Array<Body>;
    assert.deepEqual([offers[0]?.['quizId'], offers[0]?.['correct']], [quiz, 3]);
    assert.equal((await to.client.post('/api/community/posts', { kind: 'challenge', quizId: quiz })).status, 404, 'someone else’s quiz');
    const post = String((await from.client.post('/api/community/posts', { kind: 'challenge', quizId: quiz, correct: 5 })).body['id'] ?? '');
    assert.equal(post, '', 'a typed-in score is refused');
    const real = String((await from.client.post('/api/community/posts', { kind: 'challenge', quizId: quiz })).body['id']);
    assert.equal((await from.client.post('/api/community/posts', { kind: 'challenge', quizId: quiz })).status, 409);
    assert.equal((await from.client.post(`/api/community/posts/${real}/take`)).status, 409);
    const { quizId } = (await to.client.post(`/api/community/posts/${real}/take`)).body as { quizId: string };
    assert.deepEqual((await open(to.client, real)).body.challenge, { results: [], mine: null, started: true });
    await play(to.client, quizId, 4);
    const seen = (await open(from.client, real)).body;
    assert.deepEqual([seen.post['correct'], seen.post['total']], [3, 5]);
    assert.deepEqual(seen.challenge?.results.map((r) => [r.name, r.correct, r.total]), [['Lola', 4, 5]]);
    await w.db.query(`UPDATE community_tries SET started_at = started_at - interval '1 minute'`);
    assert.equal((await to.client.post(`/api/community/posts/${real}/take`)).status, 409);
  });

  it('hides what several people report, or one calls unsafe, until an admin decides', async () => {
    const admin = await signedIn(w, 'admin');
    const author = await student('Musa');
    const readers = [await student('Ngozi'), await student('Obi'), await student('Peter')];
    const post = await ask(author.client, 'A rude question here');
    const report = (c: Client, reason: string, target = post) => c.post('/api/community/report', { type: 'post', id: target, reason });
    assert.equal((await report(author.client, 'rude')).status, 409);
    assert.deepEqual((await report(readers[0]!.client, 'rude')).body, { hidden: false });
    assert.deepEqual((await report(readers[0]!.client, 'spam')).body, { hidden: false }, 'one person counts once');
    await report(readers[1]!.client, 'rude');
    assert.equal((await open(readers[2]!.client, post)).status, 200);
    assert.deepEqual((await report(readers[2]!.client, 'rude')).body, { hidden: true });
    assert.equal((await open(readers[2]!.client, post)).status, 404);
    assert.equal((await open(author.client, post)).body.post.status, 'hidden');
    const review = (body: Body) => admin.client.post('/api/admin/community/review', { type: 'post', id: post, ...body });
    assert.equal((await review({ action: 'keep' })).status, 200);
    assert.equal((await open(readers[2]!.client, post)).status, 200);
    for (const r of readers) assert.deepEqual((await report(r.client, 'unsafe')).body, { hidden: false }, 'an admin already kept it');
    await review({ action: 'remove', muteDays: 7 });
    assert.equal((await open(readers[2]!.client, post)).status, 404);
    assert.equal((await author.client.post('/api/community/posts', { kind: 'question', subject: 'Chemistry', title: 'Another one' })).status, 403);
    assert.equal((await author.client.get('/api/community/posts')).status, 200, 'can still read');
    await admin.client.post(`/api/admin/community/unmute/${author.id}`);
    const second = await ask(author.client, 'Another question then');
    assert.deepEqual((await report(readers[0]!.client, 'unsafe', second)).body, { hidden: true });
    const log = JSON.stringify((await admin.client.get('/api/admin/audit')).body);
    assert.match(log, /Removed a community post by Musa and stopped them posting for 7 days/);
  });

  it('hides two people from each other after a block, and can be undone', async () => {
    const [one, two] = [await student('Rita'), await student('Sani')];
    const post = await ask(one.client, 'Question from Rita');
    await reply(two.client, post, 'Annoying answer');
    const answerId = (await open(one.client, post)).body.answers[0]?.id;
    await one.client.post('/api/community/block', { type: 'answer', id: answerId });
    assert.equal((await open(one.client, post)).body.answers.length, 0);
    assert.equal((await open(two.client, post)).status, 404);
    assert.equal((await two.client.post(`/api/community/posts/${post}/answers`, { body: 'Again' })).status, 404);
    assert.ok(!(await feed(two.client)).posts.some((p) => p.id === post));
    const blocked = (await one.client.get('/api/community/blocks')).body['blocked'] as Array<{ key: string; name: string }>;
    assert.equal(blocked[0]?.name, 'Sani');
    await one.client.del(`/api/community/blocks/${blocked[0]?.key ?? ''}`);
    assert.equal((await open(two.client, post)).status, 200);
  });

  it('lets people delete only their own, and wipes it after 30 days', async () => {
    const [one, two] = [await student('Tola'), await student('Uche')];
    const post = await ask(one.client, 'Delete me later');
    assert.equal((await two.client.post('/api/community/delete', { type: 'post', id: post })).status, 404);
    assert.equal((await one.client.post('/api/community/delete', { type: 'post', id: post })).status, 200);
    assert.equal((await open(one.client, post)).status, 404);
    await w.runner.runPeriodic('community.purge');
    assert.ok(await w.db.first('SELECT 1 FROM community_posts WHERE id = $1', [post]));
    await w.db.query(`UPDATE community_posts SET status_at = now() - interval '31 days' WHERE id = $1`, [post]);
    await w.runner.runPeriodic('community.purge');
    assert.equal(await w.db.first('SELECT 1 FROM community_posts WHERE id = $1', [post]), undefined);
  });

  it('filters and pages without repeats, and limits how much one person posts', async () => {
    const reader = await student('Vera');
    for (let p = 0; p < 3; p++) {
      const writer = await student('Writer', 'jss1');
      for (let i = 0; i < 10; i++) await ask(writer.client, `Paging question ${String(p)}-${String(i)}`);
      if (p === 0) assert.equal((await writer.client.post('/api/community/posts', { kind: 'question', subject: 'Chemistry', title: 'Eleventh today' })).status, 429);
    }
    const first = await feed(reader.client, '?level=jss1&kind=question');
    const second = await feed(reader.client, `?level=jss1&kind=question&before=${String(first.next)}`);
    const ids = [...first.posts, ...second.posts].map((p) => p.id);
    assert.deepEqual([first.posts.length, second.posts.length, second.next, new Set(ids).size], [20, 10, null, 30]);
    assert.equal((await feed(reader.client, '?subject=Physics&level=jss1')).posts.length, 0);
    assert.equal((await feed(reader.client, '?mine=1')).posts.length, 0);
  });

  it('lets teachers help, and keeps the admin pages for admins', async () => {
    const asker = await student('Wale');
    const teacher = await signedIn(w, 'teacher', 'Bello Teacher');
    await teacher.client.post('/api/community/agree');
    const post = await ask(asker.client);
    await reply(teacher.client, post, 'Start with the metals.');
    assert.deepEqual((await open(asker.client, post)).body.answers[0]?.author, { name: 'Bello', level: null, teacher: true, me: false });
    assert.equal((await teacher.client.post('/api/community/posts', { kind: 'question', subject: 'Chemistry', title: 'Hello class' })).status, 403);
    for (const c of [asker.client, teacher.client]) assert.equal((await c.get('/api/admin/community')).status, 403);
    assert.equal((await new Client(w.app).get('/api/community/posts')).status, 401);
  });
});
