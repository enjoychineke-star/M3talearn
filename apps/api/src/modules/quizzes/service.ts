import { randomInt } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { conflict, notFound, rateLimited, validation } from '../../platform/errors.js';
import { levelOfTopicId, levelsFor, type Level } from '../../platform/levels.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import { evaluateQuiz, nextDifficulty, QUIZ_LENGTH, STARTING_CONFIDENCE, STARTING_SUBJECT_SCORE, type AnswerRecord, type Difficulty, type Evaluation } from './evaluator.js';

const LABELS = 'abcd';
const MAX_MS = 600_000;

export interface QuestionOut {
  readonly id: string;
  readonly number: number;
  readonly difficulty: Difficulty;
  readonly prompt: string;
  readonly options: readonly { id: string; text: string }[];
}

export interface QuizResult {
  readonly correct: number;
  readonly total: number;
  readonly topic: string;
  readonly review: readonly { prompt: string; difficulty: Difficulty; correct: boolean; yourAnswer: string; correctAnswer: string; explanation: string }[];
  readonly evaluation: {
    readonly confidence: { before: number; after: number };
    readonly subject: { name: string; before: number | null; after: number };
    readonly reasons: readonly string[];
  };
}

export interface AnswerOut {
  readonly correct: boolean;
  readonly correctOptionId: string;
  readonly explanation: string;
  readonly next: QuestionOut | null;
  readonly result: QuizResult | null;
}

export interface StudentPerformance {
  /** Mean of the subject averages, or null before the first quiz. */
  readonly average: number | null;
  readonly subjects: Readonly<Record<string, number>>;
  readonly trend: 'up' | 'down' | 'flat';
  readonly lastActiveAt: Date | null;
}

/** How many questions on one topic a student has answered, and got right. */
export interface TopicMarks {
  readonly id: string;
  readonly name: string;
  readonly correct: number;
  readonly total: number;
}

export interface QuizStart {
  readonly quizId: string;
  readonly total: number;
  readonly question: QuestionOut;
}

/** A quiz a student finished. */
export interface FinishedQuiz {
  readonly userId: string;
  readonly topicId: string;
  readonly finishedAt: Date;
  readonly correct: number;
  readonly total: number;
}

/** A topic with enough questions to fill a quiz. */
export interface QuizTopic {
  readonly id: string;
  readonly name: string;
  readonly subject: string;
  readonly level: Level | null;
}

/** A question in the bank, as staff see it. The correct answer is first. */
export interface BankQuestion {
  readonly id: string;
  readonly difficulty: Difficulty;
  readonly prompt: string;
  readonly options: readonly string[];
  readonly explanation: string;
}

/** One finished quiz, as other modules see it. */
export interface HistoryAttempt {
  readonly topicId: string;
  readonly subject: string;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly percent: number;
  readonly confidenceBefore: number;
  readonly confidenceAfter: number;
  /** Null when this was the first quiz in the subject. */
  readonly subjectBefore: number | null;
  readonly subjectAfter: number;
}

/** A student's quiz history, enough to rebuild what they knew at any past day. */
export interface QuizHistory {
  readonly topics: readonly { id: string; name: string; subject: string }[];
  /** Finished quizzes from the last HISTORY_DAYS days, oldest first. */
  readonly attempts: readonly HistoryAttempt[];
  /** Current confidence, or null before the first quiz. */
  readonly confidence: number | null;
  /** Current score for each subject the student has been quizzed on. */
  readonly subjectScores: Readonly<Record<string, number>>;
  /** Every answer ever given, per topic. */
  readonly answers: Readonly<Record<string, { correct: number; total: number }>>;
}

export const HISTORY_DAYS = 400;

/** What a student got wrong, in words, for the tutor to explain. Only ever built from an answer they have already given. */
export interface Mistake {
  readonly topicId: string;
  readonly topic: string;
  readonly prompt: string;
  readonly yourAnswer: string;
  readonly correctAnswer: string;
  /** The explanation written with the question. */
  readonly explanation: string;
}

/** A question to add to the bank. The correct answer is first; the server shuffles on delivery. */
export interface NewQuestion {
  readonly id: string;
  readonly topicId: string;
  readonly topicName: string;
  readonly subject: string;
  readonly difficulty: Difficulty;
  readonly prompt: string;
  readonly options: readonly [string, string, string, string];
  readonly explanation: string;
}

/** A topic can be quizzed once it has enough questions to fill a quiz. */
const QUIZZABLE = `id IN (SELECT topic_id FROM questions WHERE active GROUP BY topic_id HAVING count(*) >= ${QUIZ_LENGTH})`;

/** Quizzes in one subject, or in any when $2 is null. */
const IN_SUBJECT = '($2::text IS NULL OR topic_id IN (SELECT id FROM topics WHERE subject = $2))';

/** Topics of the student's class, or everything when $1 is null. */
const IN_CLASS = '($1::text[] IS NULL OR level IS NULL OR level = ANY($1))';

/** The first topics were made before the curriculum had ids. A question filed under the curriculum id joins the topic that exists. */
const SAME_TOPIC: Readonly<Record<string, string>> = {
  'mathematics.ss3.chain-rule': 'chain-rule',
  'mathematics.ss3.integration': 'integration',
  'mathematics.ss2.matrices-and-determinants': 'matrices',
};
const storedTopic = (id: string): string => SAME_TOPIC[id] ?? id;

interface QuestionRow {
  id: string;
  topic_id: string;
  difficulty: Difficulty;
  prompt: string;
  options: string[];
  explanation: string;
}

interface AttemptRow {
  id: string;
  user_id: string;
  topic_id: string;
  difficulty: Difficulty;
  current_question_id: string | null;
  current_order: number[] | null;
  shown_at: Date | null;
}

export const answerBody = z.object({
  questionId: z.string().min(1).max(40),
  optionId: z.string().length(1),
  ms: z.number().finite(),
});

/** Fisher–Yates with a cryptographic source, so the correct answer's position cannot be predicted. */
function shuffled<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const a = copy[i] as T;
    copy[i] = copy[j] as T;
    copy[j] = a;
  }
  return copy;
}

export class QuizService {
  constructor(
    private readonly db: Db,
    private readonly limiter: RateLimiter,
  ) {}

  async overview(userId: string, level: Level | null = null) {
    const [conf, subjects, topics] = await Promise.all([
      this.db.first<{ confidence: number; last_delta: number; delta_label: string }>('SELECT confidence, last_delta, delta_label FROM student_confidence WHERE user_id = $1', [userId]),
      this.db.query<{ subject: string; score: number }>('SELECT subject, score FROM student_subjects WHERE user_id = $1', [userId]),
      this.classTopics(level),
    ]);
    const scores = new Map(subjects.map((s) => [s.subject, s.score]));
    return {
      confidence: {
        percent: conf?.confidence ?? STARTING_CONFIDENCE,
        delta: conf?.last_delta ?? 0,
        // Optional in the contract: a brand-new student has no "since when" to describe.
        ...(conf ? { deltaLabel: conf.delta_label } : {}),
      },
      topics: topics.map((t) => ({ id: t.id, name: t.name, subject: t.subject, subjectScore: scores.get(t.subject) ?? STARTING_SUBJECT_SCORE, tried: scores.has(t.subject) })),
    };
  }

  async start(userId: string, topicId: string, level: Level | null = null): Promise<QuizStart> {
    const gate = await this.limiter.hit(`quiz:start:${userId}`, 30, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    return this.db.tx(async (tx) => {
      const topic = await tx.first<{ id: string }>(`SELECT id FROM topics WHERE id = $2 AND ${IN_CLASS} AND ${QUIZZABLE}`, [levelsFor(level), topicId]);
      if (!topic) throw notFound('That topic does not exist.');
      await tx.query(`UPDATE quiz_attempts SET status = 'abandoned' WHERE user_id = $1 AND status = 'active'`, [userId]);
      const attempt = await tx.first<{ id: string }>('INSERT INTO quiz_attempts (user_id, topic_id) VALUES ($1, $2) RETURNING id', [userId, topicId]);
      if (!attempt) throw new Error('attempt insert failed');
      const question = await this.present(tx, attempt.id, topicId, 2, [], 1);
      return { quizId: attempt.id, total: QUIZ_LENGTH, question };
    });
  }

  async answer(userId: string, quizId: string, input: { questionId: string; optionId: string; ms: number }): Promise<AnswerOut> {
    if (!z.string().uuid().safeParse(quizId).success) throw notFound('No such quiz.');
    const shown = LABELS.indexOf(input.optionId);
    if (shown < 0) throw validation('Pick one of the answers shown.');
    return this.db.tx(async (tx) => {
      // The row lock makes a double-click or a replayed request wait its turn instead of counting twice.
      const attempt = await tx.first<AttemptRow>(
        `SELECT id, user_id, topic_id, difficulty, current_question_id, current_order, shown_at
           FROM quiz_attempts WHERE id = $1 AND user_id = $2 AND status = 'active' FOR UPDATE`,
        [quizId, userId],
      );
      if (!attempt) throw notFound('No such quiz.');
      if (attempt.current_question_id !== input.questionId || !attempt.current_order || !attempt.shown_at) throw conflict('That question is no longer open.');

      const q = await tx.first<QuestionRow>('SELECT * FROM questions WHERE id = $1', [input.questionId]);
      if (!q) throw notFound('No such question.');
      const chosen = attempt.current_order[shown] ?? -1;
      const correct = chosen === 0;
      const correctOptionId = LABELS.charAt(attempt.current_order.indexOf(0));
      // The browser reports how long the student thought; it can claim less than the real time but never more.
      const elapsed = Math.max(0, Date.now() - attempt.shown_at.getTime());
      const ms = Math.round(Math.min(Math.max(0, input.ms), MAX_MS, elapsed));

      const done = (await tx.first<{ n: number }>('SELECT count(*) AS n FROM quiz_answers WHERE attempt_id = $1', [attempt.id]))?.n ?? 0;
      await tx.query('INSERT INTO quiz_answers (attempt_id, position, question_id, difficulty, correct, ms, chosen) VALUES ($1, $2, $3, $4, $5, $6, $7)', [attempt.id, done + 1, q.id, q.difficulty, correct, ms, chosen]);

      if (done + 1 < QUIZ_LENGTH) {
        const asked = (await tx.query<{ question_id: string }>('SELECT question_id FROM quiz_answers WHERE attempt_id = $1', [attempt.id])).map((r) => r.question_id);
        const next = await this.present(tx, attempt.id, attempt.topic_id, nextDifficulty(q.difficulty, correct), asked, done + 2);
        return { correct, correctOptionId, explanation: q.explanation, next, result: null };
      }
      const result = await this.finish(tx, attempt);
      return { correct, correctOptionId, explanation: q.explanation, next: null, result };
    });
  }

  /** For other modules: how each student is doing, from their quiz history. */
  async performance(userIds: readonly string[], subject: string | null = null): Promise<Map<string, StudentPerformance>> {
    const ids = [...new Set(userIds)];
    const out = new Map<string, StudentPerformance>();
    if (ids.length === 0) return out;
    const [subjects, recent, active] = await Promise.all([
      this.db.query<{ user_id: string; subject: string; score: number }>('SELECT user_id, subject, score FROM student_subjects WHERE user_id = ANY($1::uuid[]) AND ($2::text IS NULL OR subject = $2)', [ids, subject]),
      this.db.query<{ user_id: string; percent: number; rn: number }>(
        `SELECT user_id, percent, rn FROM (
           SELECT user_id, percent, row_number() OVER (PARTITION BY user_id ORDER BY finished_at DESC) AS rn
             FROM quiz_attempts WHERE status = 'done' AND user_id = ANY($1::uuid[]) AND ${IN_SUBJECT}) t WHERE rn <= 6`,
        [ids, subject],
      ),
      this.db.query<{ user_id: string; last: Date }>(`SELECT user_id, max(coalesce(finished_at, started_at)) AS last FROM quiz_attempts WHERE user_id = ANY($1::uuid[]) AND ${IN_SUBJECT} GROUP BY user_id`, [ids, subject]),
    ]);
    for (const id of ids) {
      const mine = subjects.filter((s) => s.user_id === id);
      const bySubject: Record<string, number> = {};
      for (const s of mine) bySubject[s.subject] = s.score;
      const scores = mine.map((s) => s.score);
      const latest = recent.filter((r) => r.user_id === id && r.rn <= 3).map((r) => r.percent);
      const earlier = recent.filter((r) => r.user_id === id && r.rn > 3).map((r) => r.percent);
      const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
      let trend: 'up' | 'down' | 'flat' = 'flat';
      if (latest.length > 0 && earlier.length > 0) {
        const diff = mean(latest) - mean(earlier);
        trend = diff >= 5 ? 'up' : diff <= -5 ? 'down' : 'flat';
      }
      out.set(id, {
        average: scores.length > 0 ? Math.round(mean(scores)) : null,
        subjects: bySubject,
        trend,
        lastActiveAt: active.find((a) => a.user_id === id)?.last ?? null,
      });
    }
    return out;
  }

  /** For classes: each student's marks in every topic they have finished a quiz on, in one subject or in all. */
  async topicMarks(userIds: readonly string[], subject: string | null): Promise<Map<string, TopicMarks[]>> {
    const out = new Map<string, TopicMarks[]>();
    if (userIds.length === 0) return out;
    const rows = await this.db.query<{ user_id: string; id: string; name: string; correct: number; total: number }>(
      `SELECT a.user_id, t.id, t.name, (count(*) FILTER (WHERE qa.correct))::int AS correct, count(*)::int AS total
         FROM quiz_attempts a JOIN quiz_answers qa ON qa.attempt_id = a.id JOIN topics t ON t.id = a.topic_id
        WHERE a.status = 'done' AND a.user_id = ANY($1::uuid[]) AND ($2::text IS NULL OR t.subject = $2)
        GROUP BY a.user_id, t.id`,
      [[...new Set(userIds)], subject],
    );
    for (const { user_id, ...marks } of rows) out.set(user_id, [...(out.get(user_id) ?? []), marks]);
    return out;
  }

  /** For classes: the quizzes these students finished on these topics since a moment. */
  async finished(userIds: readonly string[], topicIds: readonly string[], since: Date): Promise<FinishedQuiz[]> {
    if (userIds.length === 0 || topicIds.length === 0) return [];
    const rows = await this.db.query<{ user_id: string; topic_id: string; finished_at: Date; correct: number; total: number }>(
      `SELECT user_id, topic_id, finished_at, correct, total FROM quiz_attempts
        WHERE status = 'done' AND user_id = ANY($1::uuid[]) AND topic_id = ANY($2::text[]) AND finished_at >= $3`,
      [userIds, topicIds, since],
    );
    return rows.map((r) => ({ userId: r.user_id, topicId: r.topic_id, finishedAt: r.finished_at, correct: r.correct, total: r.total }));
  }

  private classTopics(level: Level | null): Promise<QuizTopic[]> {
    return this.db.query<QuizTopic>(`SELECT id, name, subject, level FROM topics WHERE ${IN_CLASS} AND ${QUIZZABLE} ORDER BY subject, name`, [levelsFor(level)]);
  }

  /** For other modules: the topic list, for every class. */
  topics(): Promise<QuizTopic[]> {
    return this.classTopics(null);
  }

  /** For the tutor: the details of one question the student answered wrongly. Null for anything else, including right answers. */
  async mistake(userId: string, quizId: string, position: number): Promise<Mistake | null> {
    if (!z.string().uuid().safeParse(quizId).success) return null;
    const row = await this.db.first<{ topic_id: string; topic: string; prompt: string; options: string[]; explanation: string; chosen: number; correct: boolean }>(
      `SELECT t.id AS topic_id, t.name AS topic, q.prompt, q.options, q.explanation, qa.chosen, qa.correct
         FROM quiz_answers qa
         JOIN quiz_attempts a ON a.id = qa.attempt_id
         JOIN questions q ON q.id = qa.question_id
         JOIN topics t ON t.id = a.topic_id
        WHERE a.id = $1 AND a.user_id = $2 AND qa.position = $3`,
      [quizId, userId, position],
    );
    if (!row || row.correct) return null;
    return {
      topicId: row.topic_id,
      topic: row.topic,
      prompt: row.prompt,
      yourAnswer: row.options[Math.max(0, row.chosen)] ?? '',
      correctAnswer: row.options[0] ?? '',
      explanation: row.explanation,
    };
  }

  /** For authoring: adds one approved question (and its topic, if new). Safe to repeat: the same id is added once. */
  async publishQuestion(q: NewQuestion): Promise<void> {
    const topicId = storedTopic(q.topicId);
    await this.db.tx(async (tx) => {
      await tx.query('INSERT INTO topics (id, name, subject, level) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING', [topicId, q.topicName, q.subject, levelOfTopicId(q.topicId)]);
      await tx.query(
        `INSERT INTO questions (id, topic_id, difficulty, prompt, options, explanation) VALUES ($1, $2, $3, $4, $5::jsonb, $6)
         ON CONFLICT (id) DO NOTHING`,
        [q.id, topicId, q.difficulty, q.prompt, JSON.stringify(q.options), q.explanation],
      );
    });
  }

  /** For authoring: takes a question out of use. Quizzes already open may finish; no new quiz will show it. */
  async retireQuestion(id: string): Promise<boolean> {
    const row = await this.db.first<{ id: string }>('UPDATE questions SET active = false WHERE id = $1 RETURNING id', [id]);
    return Boolean(row);
  }

  /** For authoring: the ids of the questions students can get, by topic. */
  async questionIds(topicIds: readonly string[]): Promise<Map<string, string[]>> {
    const rows = await this.db.query<{ id: string; topic_id: string }>('SELECT id, topic_id FROM questions WHERE active AND topic_id = ANY($1::text[])', [topicIds.map(storedTopic)]);
    return new Map(topicIds.map((id) => [id, rows.filter((r) => r.topic_id === storedTopic(id)).map((r) => r.id)]));
  }

  /** For authoring: the questions students can get on one topic, with their answers. Staff only. */
  bank(topicId: string): Promise<BankQuestion[]> {
    return this.db.query<BankQuestion>('SELECT id, difficulty, prompt, options, explanation FROM questions WHERE active AND topic_id = $1 ORDER BY difficulty, id', [storedTopic(topicId)]);
  }

  /** For other modules: the student's finished quizzes and how each one moved their numbers. */
  async history(userId: string, now: Date, level: Level | null = null): Promise<QuizHistory> {
    const since = new Date(now.getTime() - HISTORY_DAYS * 86_400_000);
    const [topics, attempts, conf, subjects, answers] = await Promise.all([
      this.classTopics(level),
      this.db.query<{ topic_id: string; subject: string; started_at: Date; finished_at: Date; percent: number; confidence_before: number; confidence_after: number; subject_before: number | null; subject_after: number }>(
        `SELECT a.topic_id, t.subject, a.started_at, a.finished_at, a.percent, a.confidence_before, a.confidence_after, a.subject_before, a.subject_after
           FROM quiz_attempts a JOIN topics t ON t.id = a.topic_id
          WHERE a.user_id = $1 AND a.status = 'done' AND a.finished_at >= $2
          ORDER BY a.finished_at DESC LIMIT 5000`,
        [userId, since],
      ),
      this.db.first<{ confidence: number }>('SELECT confidence FROM student_confidence WHERE user_id = $1', [userId]),
      this.db.query<{ subject: string; score: number }>('SELECT subject, score FROM student_subjects WHERE user_id = $1', [userId]),
      this.db.query<{ topic_id: string; correct: number; total: number }>(
        `SELECT a.topic_id, count(*) FILTER (WHERE qa.correct) AS correct, count(*) AS total
           FROM quiz_answers qa JOIN quiz_attempts a ON a.id = qa.attempt_id
          WHERE a.user_id = $1 AND a.status = 'done' GROUP BY a.topic_id`,
        [userId],
      ),
    ]);
    return {
      topics,
      attempts: attempts
        .map((r) => ({
          topicId: r.topic_id, subject: r.subject, startedAt: r.started_at, finishedAt: r.finished_at, percent: r.percent,
          confidenceBefore: r.confidence_before, confidenceAfter: r.confidence_after, subjectBefore: r.subject_before, subjectAfter: r.subject_after,
        }))
        .reverse(),
      confidence: conf?.confidence ?? null,
      subjectScores: Object.fromEntries(subjects.map((r) => [r.subject, r.score])),
      answers: Object.fromEntries(answers.map((r) => [r.topic_id, { correct: r.correct, total: r.total }])),
    };
  }

  /* ------------------------------------------------------------------ internals */

  /** Picks the unused question nearest the wanted difficulty, shuffles its answers, and records what is on screen. */
  private async present(db: Db, attemptId: string, topicId: string, wanted: Difficulty, asked: readonly string[], number: number): Promise<QuestionOut> {
    const pool = await db.query<QuestionRow>('SELECT * FROM questions WHERE topic_id = $1 AND active AND NOT (id = ANY($2::text[]))', [topicId, asked]);
    // Only possible when questions were withdrawn while this quiz was open.
    if (pool.length === 0) throw conflict('This quiz cannot continue because a question was withdrawn. Start another one.');
    const nearest = Math.min(...pool.map((q) => Math.abs(q.difficulty - wanted)));
    const choices = pool.filter((q) => Math.abs(q.difficulty - wanted) === nearest);
    const q = choices[randomInt(choices.length)] as QuestionRow;
    const order = shuffled([0, 1, 2, 3]);
    await db.query('UPDATE quiz_attempts SET difficulty = $2, current_question_id = $3, current_order = $4, shown_at = now() WHERE id = $1', [attemptId, wanted, q.id, order]);
    return { id: q.id, number, difficulty: q.difficulty, prompt: q.prompt, options: order.map((original, i) => ({ id: LABELS.charAt(i), text: q.options[original] ?? '' })) };
  }

  private async finish(tx: Db, attempt: AttemptRow): Promise<QuizResult> {
    const topic = await tx.first<{ name: string; subject: string }>('SELECT name, subject FROM topics WHERE id = $1', [attempt.topic_id]);
    if (!topic) throw new Error('topic vanished');
    const answers = await tx.query<{ question_id: string; difficulty: Difficulty; correct: boolean; ms: number; chosen: number }>('SELECT question_id, difficulty, correct, ms, chosen FROM quiz_answers WHERE attempt_id = $1 ORDER BY position', [attempt.id]);

    // Lock this student's rows so two quizzes finishing together cannot both start from the same "before".
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`eval:${attempt.user_id}`]);
    const conf = await tx.first<{ confidence: number }>('SELECT confidence FROM student_confidence WHERE user_id = $1', [attempt.user_id]);
    const subj = await tx.first<{ score: number }>('SELECT score FROM student_subjects WHERE user_id = $1 AND subject = $2', [attempt.user_id, topic.subject]);
    const earlier = await tx.first<{ n: number }>(
      "SELECT count(*)::int AS n FROM quiz_attempts a JOIN topics t ON t.id = a.topic_id WHERE a.user_id = $1 AND a.status = 'done' AND t.subject = $2",
      [attempt.user_id, topic.subject],
    );
    const records: AnswerRecord[] = answers.map((a) => ({ difficulty: a.difficulty, correct: a.correct, ms: a.ms }));
    const evaluation: Evaluation = evaluateQuiz({
      confidence: conf?.confidence ?? STARTING_CONFIDENCE,
      subjectScore: subj?.score ?? null,
      subjectQuizzes: earlier?.n ?? 0,
      subjectName: topic.subject,
      answers: records,
    });

    await tx.query(
      `INSERT INTO student_confidence (user_id, confidence, last_delta, delta_label) VALUES ($1, $2, $3, 'after your last quiz')
       ON CONFLICT (user_id) DO UPDATE SET confidence = EXCLUDED.confidence, last_delta = EXCLUDED.last_delta, delta_label = EXCLUDED.delta_label, updated_at = now()`,
      [attempt.user_id, evaluation.confidenceAfter, evaluation.confidenceAfter - evaluation.confidenceBefore],
    );
    await tx.query(
      `INSERT INTO student_subjects (user_id, subject, score) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, subject) DO UPDATE SET score = EXCLUDED.score, updated_at = now()`,
      [attempt.user_id, topic.subject, evaluation.subjectAfter],
    );
    const right = answers.filter((a) => a.correct).length;
    await tx.query(
      `UPDATE quiz_attempts SET status = 'done', finished_at = now(), current_question_id = NULL, current_order = NULL, correct = $2, total = $3, percent = $4,
              confidence_before = $5, confidence_after = $6, subject_before = $7, subject_after = $8 WHERE id = $1`,
      [attempt.id, right, answers.length, evaluation.percent, evaluation.confidenceBefore, evaluation.confidenceAfter, evaluation.subjectBefore, evaluation.subjectAfter],
    );

    const questions = await tx.query<QuestionRow>('SELECT * FROM questions WHERE id = ANY($1::text[])', [answers.map((a) => a.question_id)]);
    const byId = new Map(questions.map((q) => [q.id, q]));
    return {
      correct: right,
      total: answers.length,
      topic: topic.name,
      review: answers.map((a) => {
        const q = byId.get(a.question_id);
        return {
          prompt: q?.prompt ?? '',
          difficulty: a.difficulty,
          correct: a.correct,
          yourAnswer: q?.options[Math.max(0, a.chosen)] ?? '',
          correctAnswer: q?.options[0] ?? '',
          explanation: q?.explanation ?? '',
        };
      }),
      evaluation: {
        confidence: { before: evaluation.confidenceBefore, after: evaluation.confidenceAfter },
        subject: { name: topic.subject, before: evaluation.subjectBefore, after: evaluation.subjectAfter },
        reasons: evaluation.reasons,
      },
    };
  }
}
