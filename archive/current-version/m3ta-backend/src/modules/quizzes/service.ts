import { randomInt } from 'node:crypto';
import { z } from 'zod';
import type { CacheStore } from '../../platform/cache.js';
import type { Db } from '../../platform/db.js';
import { conflict, notFound, rateLimited, validation } from '../../platform/errors.js';
import { enqueue } from '../../platform/jobs.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import { evaluateQuiz, nextDifficulty, QUIZ_LENGTH, STARTING_CONFIDENCE, STARTING_SUBJECT_SCORE, type AnswerRecord, type Difficulty, type Evaluation } from './evaluator.js';
import { verifyNumericQuestion } from './verifier.js';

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
    readonly subject: { name: string; before: number; after: number };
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

/** One finished quiz, as other modules see it. */
export interface HistoryAttempt {
  readonly topicId: string;
  readonly subject: string;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly percent: number;
  readonly confidenceBefore: number;
  readonly confidenceAfter: number;
  readonly subjectBefore: number;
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

export const generateQuestionBody = z.object({
  topicId: z.string().min(1).max(60),
  difficulty: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  prompt: z.string().trim().min(5).max(1000),
  options: z.tuple([
    z.string().trim().min(1).max(300),
    z.string().trim().min(1).max(300),
    z.string().trim().min(1).max(300),
    z.string().trim().min(1).max(300),
  ]),
  explanation: z.string().trim().min(5).max(1000),
});
export type GenerateQuestionBody = z.infer<typeof generateQuestionBody>;

export const approveQuestionBody = z.object({
  prompt: z.string().trim().min(5).max(1000).optional(),
  options: z.tuple([
    z.string().trim().min(1).max(300),
    z.string().trim().min(1).max(300),
    z.string().trim().min(1).max(300),
    z.string().trim().min(1).max(300),
  ]).optional(),
  explanation: z.string().trim().min(5).max(1000).optional(),
});
export type ApproveQuestionBody = z.infer<typeof approveQuestionBody>;

export const rejectQuestionBody = z.object({
  reason: z.string().trim().min(1).max(500),
});
export type RejectQuestionBody = z.infer<typeof rejectQuestionBody>;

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
  private readonly db: Db;
  private readonly limiter: RateLimiter;
  private readonly cache?: CacheStore;

  constructor(
    db: Db,
    limiter: RateLimiter,
    cache?: CacheStore,
  ) {
    this.db = db;
    this.limiter = limiter;
    this.cache = cache;
  }

  async overview(userId: string) {
    const [conf, subjects, topics] = await Promise.all([
      this.db.first<{ confidence: number; last_delta: number; delta_label: string }>('SELECT confidence, last_delta, delta_label FROM student_confidence WHERE user_id = $1', [userId]),
      this.db.query<{ subject: string; score: number }>('SELECT subject, score FROM student_subjects WHERE user_id = $1', [userId]),
      this.db.query<{ id: string; name: string; subject: string }>('SELECT id, name, subject FROM topics ORDER BY subject, name'),
    ]);
    const scores = new Map(subjects.map((s) => [s.subject, s.score]));
    return {
      confidence: {
        percent: conf?.confidence ?? STARTING_CONFIDENCE,
        delta: conf?.last_delta ?? 0,
        // Optional in the contract: a brand-new student has no "since when" to describe.
        ...(conf ? { deltaLabel: conf.delta_label } : {}),
      },
      topics: topics.map((t) => ({ id: t.id, name: t.name, subject: t.subject, subjectScore: scores.get(t.subject) ?? STARTING_SUBJECT_SCORE })),
    };
  }

  async start(userId: string, topicId: string): Promise<{ quizId: string; total: number; question: QuestionOut }> {
    const gate = await this.limiter.hit(`quiz:start:${userId}`, 30, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    return this.db.tx(async (tx) => {
      const topic = await tx.first<{ id: string }>('SELECT id FROM topics WHERE id = $1', [topicId]);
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
  async performance(userIds: readonly string[]): Promise<Map<string, StudentPerformance>> {
    const ids = [...new Set(userIds)];
    const out = new Map<string, StudentPerformance>();
    if (ids.length === 0) return out;
    const [subjects, recent, active] = await Promise.all([
      this.db.query<{ user_id: string; subject: string; score: number }>('SELECT user_id, subject, score FROM student_subjects WHERE user_id = ANY($1::uuid[])', [ids]),
      this.db.query<{ user_id: string; percent: number; rn: number }>(
        `SELECT user_id, percent, rn FROM (
           SELECT user_id, percent, row_number() OVER (PARTITION BY user_id ORDER BY finished_at DESC) AS rn
             FROM quiz_attempts WHERE status = 'done' AND user_id = ANY($1::uuid[])) t WHERE rn <= 6`,
        [ids],
      ),
      this.db.query<{ user_id: string; last: Date }>('SELECT user_id, max(coalesce(finished_at, started_at)) AS last FROM quiz_attempts WHERE user_id = ANY($1::uuid[]) GROUP BY user_id', [ids]),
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

  /** For other modules: the topic list (cached for sub-50ms reads at scale). */
  async topics(): Promise<Array<{ id: string; name: string; subject: string }>> {
    if (this.cache) {
      return this.cache.wrap('quizzes:topics', 300, () =>
        this.db.query<{ id: string; name: string; subject: string }>('SELECT id, name, subject FROM topics ORDER BY subject, name'),
      );
    }
    return this.db.query<{ id: string; name: string; subject: string }>('SELECT id, name, subject FROM topics ORDER BY subject, name');
  }

  /** For other modules: the student's finished quizzes and how each one moved their numbers. */
  async history(userId: string, now: Date): Promise<QuizHistory> {
    const since = new Date(now.getTime() - HISTORY_DAYS * 86_400_000);
    const [topics, attempts, conf, subjects, answers] = await Promise.all([
      this.db.query<{ id: string; name: string; subject: string }>('SELECT id, name, subject FROM topics ORDER BY subject, name'),
      this.db.query<{ topic_id: string; subject: string; started_at: Date; finished_at: Date; percent: number; confidence_before: number; confidence_after: number; subject_before: number; subject_after: number }>(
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
    const all = this.cache
      ? await this.cache.wrap(`quizzes:topic_pool:${topicId}`, 180, () =>
          db.query<QuestionRow>('SELECT * FROM questions WHERE topic_id = $1', [topicId]),
        )
      : await db.query<QuestionRow>('SELECT * FROM questions WHERE topic_id = $1', [topicId]);
    const pool = all.filter((q) => !asked.includes(q.id));
    if (pool.length === 0) throw new Error(`Topic ${topicId} has no unused questions`);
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
    const records: AnswerRecord[] = answers.map((a) => ({ difficulty: a.difficulty, correct: a.correct, ms: a.ms }));
    const evaluation: Evaluation = evaluateQuiz({
      confidence: conf?.confidence ?? STARTING_CONFIDENCE,
      subjectScore: subj?.score ?? STARTING_SUBJECT_SCORE,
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

  /** Drafts an AI-generated question into the review queue. Never seen by students until approved. */
  async createGeneratedQuestion(creatorId: string, input: GenerateQuestionBody): Promise<{ id: string; status: string; numericVerified: boolean; checkReason: string }> {
    const topic = await this.db.first<{ id: string }>('SELECT id FROM topics WHERE id = $1', [input.topicId]);
    if (!topic) throw notFound('Topic does not exist.');

    const check = verifyNumericQuestion(input.prompt, input.options);
    const row = await this.db.first<{ id: string; status: string; numeric_verified: boolean; numeric_check_reason: string }>(
      `INSERT INTO generated_questions (topic_id, difficulty, prompt, options, explanation, numeric_verified, numeric_check_reason, status, created_by)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, 'pending', $8)
       RETURNING id, status, numeric_verified, numeric_check_reason`,
      [input.topicId, input.difficulty, input.prompt, JSON.stringify(input.options), input.explanation, check.verified, check.reason, creatorId],
    );
    if (!row) throw new Error('Failed to create generated question');
    return {
      id: row.id,
      status: row.status,
      numericVerified: row.numeric_verified,
      checkReason: row.numeric_check_reason,
    };
  }

  /** Lists draft questions in the review queue for teacher inspection. */
  async listReviewQueue(status: 'pending' | 'approved' | 'rejected' = 'pending', topicId?: string) {
    return this.db.query<{
      id: string;
      topic_id: string;
      difficulty: number;
      prompt: string;
      options: string[];
      explanation: string;
      numeric_verified: boolean;
      numeric_check_reason: string;
      status: string;
      created_by: string;
      reviewed_by: string | null;
      created_at: Date;
    }>(
      `SELECT id, topic_id, difficulty, prompt, options, explanation, numeric_verified, numeric_check_reason, status, created_by, reviewed_by, created_at
         FROM generated_questions
        WHERE status = $1 AND ($2::text IS NULL OR topic_id = $2)
        ORDER BY created_at DESC`,
      [status, topicId ?? null],
    );
  }

  /**
   * Approves a question after verifying numeric accuracy. Once approved, it is moved
   * into the active questions bank and becomes eligible for student adaptive quizzes.
   */
  async approveGeneratedQuestion(teacherId: string, id: string, edits?: ApproveQuestionBody): Promise<{ questionId: string; status: 'approved' }> {
    return this.db.tx(async (tx) => {
      const q = await tx.first<{
        id: string;
        topic_id: string;
        difficulty: Difficulty;
        prompt: string;
        options: string[];
        explanation: string;
        status: string;
      }>('SELECT * FROM generated_questions WHERE id = $1 FOR UPDATE', [id]);
      if (!q) throw notFound('Question not found in review queue.');
      if (q.status === 'approved') throw conflict('Question has already been approved.');

      const finalPrompt = edits?.prompt ?? q.prompt;
      const finalOptions = edits?.options ?? q.options;
      const finalExplanation = edits?.explanation ?? q.explanation;

      // Ensure code verification passes
      const check = verifyNumericQuestion(finalPrompt, finalOptions);
      if (!check.verified) {
        throw validation(`Cannot approve question: code verification failed (${check.reason}). Please correct the numbers first.`);
      }

      const activeId = `gen_${id.replace(/-/g, '').slice(0, 20)}`;
      await tx.query(
        `INSERT INTO questions (id, topic_id, difficulty, prompt, options, explanation)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)
         ON CONFLICT (id) DO UPDATE SET prompt = EXCLUDED.prompt, options = EXCLUDED.options, explanation = EXCLUDED.explanation`,
        [activeId, q.topic_id, q.difficulty, finalPrompt, JSON.stringify(finalOptions), finalExplanation],
      );

      await tx.query(
        `UPDATE generated_questions
            SET status = 'approved',
                prompt = $2,
                options = $3::jsonb,
                explanation = $4,
                numeric_verified = true,
                numeric_check_reason = $5,
                reviewed_by = $6,
                reviewed_at = now()
          WHERE id = $1`,
        [id, finalPrompt, JSON.stringify(finalOptions), finalExplanation, check.reason, teacherId],
      );

      return { questionId: activeId, status: 'approved' };
    });
  }

  /** Rejects a generated question with a reason, preventing it from reaching students. */
  async rejectGeneratedQuestion(teacherId: string, id: string, reason: string): Promise<{ id: string; status: 'rejected' }> {
    const res = await this.db.first<{ id: string }>(
      `UPDATE generated_questions
          SET status = 'rejected', reviewed_by = $2, reviewed_at = now(), rejection_reason = $3
        WHERE id = $1
        RETURNING id`,
      [id, teacherId, reason],
    );
    if (!res) throw notFound('Question not found in review queue.');
    return { id: res.id, status: 'rejected' };
  }

  /**
   * Phase 3: High-concurrency async quiz submission ingestion.
   * Ingests the attempt instantly without blocking the HTTP event loop,
   * enqueues background grading, and returns tracking status.
   */
  async submitAsync(userId: string, attemptId: string): Promise<{
    evaluationId: string;
    attemptId: string;
    status: 'queued' | 'processing' | 'completed';
    queuedAt: string;
    estimatedWaitMs: number;
    result?: QuizResult;
  }> {
    const attempt = await this.db.first<AttemptRow>('SELECT * FROM quiz_attempts WHERE id = $1 AND user_id = $2', [attemptId, userId]);
    if (!attempt) throw notFound('No such quiz attempt.');

    // If attempt is already done, return existing completed evaluation
    const existing = await this.db.first<{ id: string; status: 'queued' | 'processing' | 'completed'; queued_at: Date; result: unknown }>(
      'SELECT id, status, queued_at, result FROM async_quiz_evaluations WHERE attempt_id = $1 ORDER BY queued_at DESC LIMIT 1',
      [attemptId],
    );
    if (existing) {
      return {
        evaluationId: existing.id,
        attemptId,
        status: existing.status,
        queuedAt: existing.queued_at.toISOString(),
        estimatedWaitMs: existing.status === 'completed' ? 0 : 150,
        result: existing.result as QuizResult | undefined,
      };
    }

    const row = await this.db.first<{ id: string; status: 'queued'; queued_at: Date }>(
      `INSERT INTO async_quiz_evaluations (attempt_id, user_id, status)
       VALUES ($1, $2, 'queued')
       RETURNING id, status, queued_at`,
      [attemptId, userId],
    );
    if (!row) throw new Error('Failed to queue evaluation');

    const jobId = await enqueue(this.db, 'quiz:evaluate', {
      evaluationId: row.id,
      attemptId,
      userId,
    });
    await this.db.query('UPDATE async_quiz_evaluations SET job_id = $1 WHERE id = $2', [jobId, row.id]);

    return {
      evaluationId: row.id,
      attemptId,
      status: 'queued',
      queuedAt: row.queued_at.toISOString(),
      estimatedWaitMs: 200,
    };
  }

  /** Background worker handler for async evaluation */
  async processAsyncEvaluation(db: Db, payload: { evaluationId: string; attemptId: string; userId: string }): Promise<QuizResult | null> {
    await db.query(`UPDATE async_quiz_evaluations SET status = 'processing' WHERE id = $1`, [payload.evaluationId]);
    const attempt = await db.first<AttemptRow>('SELECT * FROM quiz_attempts WHERE id = $1', [payload.attemptId]);
    if (!attempt) {
      await db.query(`UPDATE async_quiz_evaluations SET status = 'failed', error = 'Attempt not found', completed_at = now() WHERE id = $1`, [payload.evaluationId]);
      return null;
    }

    let result: QuizResult;
    try {
      result = await this.finish(db, attempt);
      await db.query(
        `UPDATE async_quiz_evaluations
            SET status = 'completed',
                completed_at = now(),
                result = $2::jsonb
          WHERE id = $1`,
        [payload.evaluationId, JSON.stringify(result)],
      );
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown evaluation error';
      await db.query(
        `UPDATE async_quiz_evaluations
            SET status = 'failed',
                completed_at = now(),
                error = $2
          WHERE id = $1`,
        [payload.evaluationId, msg],
      );
      throw err;
    }
  }

  /** Query async evaluation status and grade */
  async getAsyncEvaluation(userId: string, evaluationId: string): Promise<{
    id: string;
    attemptId: string;
    status: 'queued' | 'processing' | 'completed' | 'failed';
    result: QuizResult | null;
    error: string | null;
    queuedAt: string;
    completedAt: string | null;
  }> {
    const row = await this.db.first<{
      id: string;
      attempt_id: string;
      status: 'queued' | 'processing' | 'completed' | 'failed';
      result: QuizResult | null;
      error: string | null;
      queued_at: Date;
      completed_at: Date | null;
    }>(
      'SELECT id, attempt_id, status, result, error, queued_at, completed_at FROM async_quiz_evaluations WHERE id = $1 AND user_id = $2',
      [evaluationId, userId],
    );
    if (!row) throw notFound('Evaluation record not found.');
    return {
      id: row.id,
      attemptId: row.attempt_id,
      status: row.status,
      result: row.result,
      error: row.error,
      queuedAt: row.queued_at.toISOString(),
      completedAt: row.completed_at ? row.completed_at.toISOString() : null,
    };
  }
}
