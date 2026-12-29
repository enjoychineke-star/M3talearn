import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { evaluateQuiz, MAX_SWING, nextDifficulty } from '../src/modules/quizzes/evaluator.js';
import { signedIn, startWorld, type Client, type TestWorld } from './helpers.js';

let w: TestWorld;
before(async () => {
  w = await startWorld();
});
after(async () => w.close());

interface Question {
  id: string;
  number: number;
  difficulty: number;
  prompt: string;
  options: { id: string; text: string }[];
}
interface Answer {
  correct: boolean;
  correctOptionId: string;
  explanation: string;
  next: Question | null;
  result: {
    correct: number;
    total: number;
    topic: string;
    review: unknown[];
    evaluation: { confidence: { before: number; after: number }; subject: { name: string; before: number; after: number }; reasons: string[] };
  } | null;
}

/** The text of the right answer, read straight from the bank (tests are allowed to cheat; students are not). */
async function rightText(questionId: string): Promise<string> {
  const row = await w.db.first<{ options: string[] }>('SELECT options FROM questions WHERE id = $1', [questionId]);
  return row?.options[0] ?? '';
}

/**
 * Plays a whole quiz. `pattern[i]` says whether to answer question i correctly. `thinkMs` fakes thinking time by moving
 * the "shown at" stamp back (so the server's own clock agrees), or null to answer instantly.
 */
async function play(client: Client, topicId: string, pattern: boolean[], thinkMs: number | null = 8000): Promise<{ quizId: string; answers: Answer[]; questions: Question[] }> {
  const start = await client.post('/api/quizzes', { topicId });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const quizId = start.body['quizId'] as string;
  let question = start.body['question'] as Question;
  const answers: Answer[] = [];
  const questions: Question[] = [question];
  for (let i = 0; i < pattern.length; i++) {
    const right = await rightText(question.id);
    const correctOption = question.options.find((o) => o.text === right);
    const wrongOption = question.options.find((o) => o.text !== right);
    const pick = pattern[i] ? correctOption : wrongOption;
    assert.ok(pick);
    if (thinkMs !== null) await w.db.query(`UPDATE quiz_attempts SET shown_at = now() - make_interval(secs => $2) WHERE id = $1`, [quizId, thinkMs / 1000]);
    const res = await client.post(`/api/quizzes/${quizId}/answer`, { questionId: question.id, optionId: pick.id, ms: thinkMs ?? 0 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const body = res.body as unknown as Answer;
    answers.push(body);
    if (body.next) {
      question = body.next;
      questions.push(question);
    }
  }
  return { quizId, answers, questions };
}

describe('quiz flow', () => {
  it('shows a new student a neutral starting point and the topic list', async () => {
    const { client } = await signedIn(w, 'student');
    const res = await client.get('/api/quizzes/topics');
    assert.equal(res.status, 200);
    const conf = res.body['confidence'] as { percent: number; delta: number; deltaLabel: string };
    assert.equal(conf.percent, 60);
    assert.equal(conf.delta, 0);
    const topics = res.body['topics'] as { id: string; subject: string; subjectScore: number }[];
    assert.equal(topics.length, 15, 'no class chosen, so every topic');
    assert.ok(topics.every((t) => t.subjectScore === 70));
    assert.ok(topics.some((t) => t.id === 'chain-rule' && t.subject === 'Mathematics'));
  });

  it('is for students only', async () => {
    const teacher = await signedIn(w, 'teacher');
    assert.equal((await teacher.client.get('/api/quizzes/topics')).status, 403);
    const anon = await signedIn(w, 'student');
    anon.client.cookies.clear();
    assert.equal((await anon.client.get('/api/quizzes/topics')).status, 401);
  });

  it('never sends the answer with a question', async () => {
    const { client } = await signedIn(w, 'student');
    const start = await client.post('/api/quizzes', { topicId: 'integration' });
    assert.equal(start.body['total'], 5);
    const q = start.body['question'] as Question;
    assert.deepEqual(Object.keys(q).sort(), ['difficulty', 'id', 'number', 'options', 'prompt']);
    assert.equal(q.number, 1);
    assert.equal(q.difficulty, 2, 'a quiz starts at medium');
    assert.deepEqual(q.options.map((o) => o.id), ['a', 'b', 'c', 'd']);
    assert.ok(q.options.every((o) => Object.keys(o).sort().join() === 'id,text'));
  });

  it('five right answers raise confidence and the subject average, and explain why', async () => {
    const { client } = await signedIn(w, 'student');
    const { answers } = await play(client, 'chain-rule', [true, true, true, true, true]);
    const last = answers[4];
    assert.equal(last?.next, null);
    const r = last?.result;
    assert.ok(r);
    assert.equal(r.correct, 5);
    assert.equal(r.topic, 'Chain Rule');
    assert.equal(r.review.length, 5);
    assert.equal(r.evaluation.confidence.before, 60);
    assert.ok(r.evaluation.confidence.after > 60 && r.evaluation.confidence.after <= 60 + MAX_SWING);
    assert.equal(r.evaluation.subject.name, 'Mathematics');
    assert.equal(r.evaluation.subject.before, null, 'nothing is assumed before the first quiz');
    assert.equal(r.evaluation.subject.after, 100);
    assert.ok(r.evaluation.reasons.length >= 3);
    for (const a of answers.slice(0, 4)) assert.ok(a.next && !a.result, 'exactly one of next / result');

    const after = await client.get('/api/quizzes/topics');
    const conf = after.body['confidence'] as { percent: number; delta: number; deltaLabel: string };
    assert.equal(conf.percent, r.evaluation.confidence.after);
    assert.equal(conf.delta, conf.percent - 60);
    assert.equal(conf.deltaLabel, 'after your last quiz');
    const topics = after.body['topics'] as { subject: string; subjectScore: number }[];
    assert.ok(topics.filter((t) => t.subject === 'Mathematics').every((t) => t.subjectScore === r.evaluation.subject.after));
    assert.ok(topics.filter((t) => t.subject === 'Biology').every((t) => t.subjectScore === 70), 'other subjects untouched');
  });

  it('five wrong answers lower confidence, by at most 12 points', async () => {
    const { client } = await signedIn(w, 'student');
    const { answers } = await play(client, 'matrices', [false, false, false, false, false]);
    const e = answers[4]?.result?.evaluation;
    assert.ok(e);
    assert.ok(e.confidence.after < 60);
    assert.ok(e.confidence.before - e.confidence.after <= MAX_SWING);
    assert.ok(e.reasons.some((x) => x.includes('goes down')));
  });

  it('adapts: harder after a right answer, easier after a miss', async () => {
    const { client } = await signedIn(w, 'student');
    const up = await play(client, 'integration', [true]);
    assert.equal(up.questions[0]?.difficulty, 2);
    assert.equal(up.questions[1]?.difficulty, 3);
    const down = await play(client, 'integration', [false]);
    assert.equal(down.questions[1]?.difficulty, 1);
  });

  it('counts a fast correct answer on a medium or hard question as a guess, whatever the browser claims', async () => {
    const { client } = await signedIn(w, 'student');
    const start = await client.post('/api/quizzes', { topicId: 'integration' });
    const quizId = start.body['quizId'] as string;
    let q = start.body['question'] as Question;
    let result: Answer['result'] = null;
    for (let i = 0; i < 5; i++) {
      const right = await rightText(q.id);
      const opt = q.options.find((o) => o.text === right);
      // The browser claims ten minutes of thinking; the server knows the question was shown a moment ago.
      const res = await client.post(`/api/quizzes/${quizId}/answer`, { questionId: q.id, optionId: opt?.id, ms: 600_000 });
      assert.equal(res.status, 200);
      const body = res.body as unknown as Answer;
      if (body.next) q = body.next;
      else result = body.result;
    }
    assert.ok(result?.evaluation.reasons.some((x) => x.includes('under 1.5 seconds')), 'guesses are called out');
  });

  it('refuses a second answer to the same question, including two at once', async () => {
    const { client } = await signedIn(w, 'student');
    const start = await client.post('/api/quizzes', { topicId: 'chain-rule' });
    const quizId = start.body['quizId'] as string;
    const q = start.body['question'] as Question;
    const body = { questionId: q.id, optionId: 'a', ms: 5000 };
    const both = await Promise.all([client.post(`/api/quizzes/${quizId}/answer`, body), client.post(`/api/quizzes/${quizId}/answer`, body)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    const n = await w.db.first<{ n: number }>('SELECT count(*) AS n FROM quiz_answers WHERE attempt_id = $1', [quizId]);
    assert.equal(n?.n, 1);
    assert.equal((await client.post(`/api/quizzes/${quizId}/answer`, body)).status, 409);
  });

  it('rejects wrong question ids, bad options, unknown quizzes and other students\' quizzes', async () => {
    const a = await signedIn(w, 'student');
    const b = await signedIn(w, 'student');
    const start = await a.client.post('/api/quizzes', { topicId: 'chain-rule' });
    const quizId = start.body['quizId'] as string;
    const q = start.body['question'] as Question;
    assert.equal((await a.client.post(`/api/quizzes/${quizId}/answer`, { questionId: 'cr-nope', optionId: 'a', ms: 1 })).status, 409);
    assert.equal((await a.client.post(`/api/quizzes/${quizId}/answer`, { questionId: q.id, optionId: 'z', ms: 1 })).status, 422);
    assert.equal((await a.client.post(`/api/quizzes/${quizId}/answer`, { questionId: q.id, optionId: 'a' })).status, 422, 'ms is required');
    assert.equal((await a.client.post(`/api/quizzes/not-a-uuid/answer`, { questionId: q.id, optionId: 'a', ms: 1 })).status, 404);
    assert.equal((await b.client.post(`/api/quizzes/${quizId}/answer`, { questionId: q.id, optionId: 'a', ms: 1 })).status, 404, 'someone else\'s quiz looks like it does not exist');
    assert.equal((await a.client.post('/api/quizzes', { topicId: 'no-such-topic' })).status, 404);
    assert.equal((await a.client.post('/api/quizzes', {})).status, 422);
  });

  it('starting a new quiz abandons the one in progress', async () => {
    const { client } = await signedIn(w, 'student');
    const first = await client.post('/api/quizzes', { topicId: 'chain-rule' });
    const q1 = first.body['question'] as Question;
    await client.post('/api/quizzes', { topicId: 'integration' });
    const old = await client.post(`/api/quizzes/${first.body['quizId'] as string}/answer`, { questionId: q1.id, optionId: 'a', ms: 1 });
    assert.equal(old.status, 404);
  });

  it('limits how fast quizzes can be started', async () => {
    const { client } = await signedIn(w, 'student');
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await client.post('/api/quizzes', { topicId: 'matrices' })).status;
    assert.equal(last, 429);
  });

  it('never repeats a question within one quiz', async () => {
    const { client } = await signedIn(w, 'student');
    const { questions } = await play(client, 'chain-rule', [true, false, true, false, true]);
    const ids = questions.map((q) => q.id);
    assert.equal(new Set(ids).size, ids.length);
  });
});

describe('evaluator rules', () => {
  const answers = (n: number, correct: boolean, difficulty: 1 | 2 | 3 = 2, ms = 9000) => Array.from({ length: n }, () => ({ difficulty, correct, ms }));

  it('moves confidence by at most 12 either way', () => {
    const up = evaluateQuiz({ confidence: 10, subjectScore: 70, subjectQuizzes: 3, subjectName: 'Calculus', answers: answers(5, true, 3) });
    assert.equal(up.confidenceAfter, 22);
    assert.ok(up.reasons.some((r) => r.includes('at most 12')));
    const down = evaluateQuiz({ confidence: 95, subjectScore: 70, subjectQuizzes: 3, subjectName: 'Calculus', answers: answers(5, false, 1) });
    assert.equal(down.confidenceAfter, 83);
  });

  it('keeps confidence between 5 and 98', () => {
    assert.equal(evaluateQuiz({ confidence: 97, subjectScore: 70, subjectQuizzes: 3, subjectName: 'X', answers: answers(5, true, 3) }).confidenceAfter, 98);
    assert.equal(evaluateQuiz({ confidence: 6, subjectScore: 70, subjectQuizzes: 3, subjectName: 'X', answers: answers(5, false, 1) }).confidenceAfter, 5);
  });

  it('gives half credit for a fast right answer on medium or hard, but not on easy', () => {
    const slow = evaluateQuiz({ confidence: 60, subjectScore: 70, subjectQuizzes: 3, subjectName: 'X', answers: answers(5, true, 2, 9000) });
    const fast = evaluateQuiz({ confidence: 60, subjectScore: 70, subjectQuizzes: 3, subjectName: 'X', answers: answers(5, true, 2, 400) });
    assert.ok(fast.confidenceAfter < slow.confidenceAfter);
    const easyFast = evaluateQuiz({ confidence: 60, subjectScore: 70, subjectQuizzes: 3, subjectName: 'X', answers: answers(5, true, 1, 400) });
    const easySlow = evaluateQuiz({ confidence: 60, subjectScore: 70, subjectQuizzes: 3, subjectName: 'X', answers: answers(5, true, 1, 9000) });
    assert.equal(easyFast.confidenceAfter, easySlow.confidenceAfter);
  });

  it('starts a subject from its first quiz, never from an assumed score', () => {
    const one = evaluateQuiz({ confidence: 60, subjectScore: null, subjectQuizzes: 0, subjectName: 'Biology', answers: [...answers(1, true, 1), ...answers(4, false, 1)] });
    assert.deepEqual([one.subjectBefore, one.subjectAfter], [null, 20]);
    assert.ok(one.reasons.includes('This is your first Biology quiz, so your average there starts at 20%.'));
    const two = evaluateQuiz({ confidence: 60, subjectScore: 20, subjectQuizzes: 1, subjectName: 'Biology', answers: answers(5, true, 2) });
    assert.equal(two.subjectAfter, 60, 'the plain average of 20 and 100');
    const same = evaluateQuiz({ confidence: 60, subjectScore: 100, subjectQuizzes: 9, subjectName: 'Biology', answers: answers(5, true, 2) });
    assert.ok(same.reasons.includes('Your Biology average stays at 100%.'));
  });

  it('settles into a 75/25 blend and weights by difficulty', () => {
    const e = evaluateQuiz({ confidence: 60, subjectScore: 80, subjectQuizzes: 3, subjectName: 'X', answers: [{ difficulty: 3, correct: true, ms: 9000 }, { difficulty: 1, correct: false, ms: 9000 }] });
    assert.equal(e.percent, 75);
    assert.equal(e.subjectAfter, Math.round(80 * 0.75 + 75 * 0.25));
  });

  it('steps difficulty up and down within 1 to 3', () => {
    assert.equal(nextDifficulty(2, true), 3);
    assert.equal(nextDifficulty(3, true), 3);
    assert.equal(nextDifficulty(2, false), 1);
    assert.equal(nextDifficulty(1, false), 1);
  });
});

describe('averages from before the first quiz counted on its own', () => {
  it('are worked out again from the quizzes', async () => {
    const { id } = await signedIn(w, 'student');
    const add = (topic: string, day: number, percent: number) => w.db.query(
      `INSERT INTO quiz_attempts (user_id, topic_id, status, finished_at, correct, total, percent, confidence_before, confidence_after, subject_before, subject_after)
       VALUES ($1, $2, 'done', now() - $3 * interval '1 day', 1, 5, $4, 60, 60, 70, 70)`, [id, topic, day, percent]);
    for (const [day, percent] of [[5, 20], [4, 100], [3, 60], [2, 100], [1, 100]] as const) await add('chain-rule', day, percent);
    await w.db.query("INSERT INTO student_subjects (user_id, subject, score) VALUES ($1, 'Mathematics', 70)", [id]);
    await w.db.query(await readFile(new URL('../src/modules/quizzes/migrations/005_true_subject_scores.sql', import.meta.url), 'utf8'));
    const rows = await w.db.query<{ b: number | null; a: number }>('SELECT subject_before AS b, subject_after AS a FROM quiz_attempts WHERE user_id = $1 ORDER BY finished_at', [id]);
    assert.deepEqual(rows.map((r) => [r.b, r.a]), [[null, 20], [20, 60], [60, 60], [60, 70], [70, 78]]);
    assert.equal((await w.db.first<{ score: number }>('SELECT score FROM student_subjects WHERE user_id = $1', [id]))?.score, 78);
  });
});
