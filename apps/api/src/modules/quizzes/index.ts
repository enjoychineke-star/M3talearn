import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { Level } from '../../platform/levels.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { BankTopic } from './builder.js';
import { QUIZ_LENGTH } from './evaluator.js';
import { answerBody, MAX_QUIZ_LENGTH, QuizService, type BankQuestion, type ExamQuestion, type WorkedExample, type FinishedQuiz, type QuizStart, type QuizTopic, type TopicMarks, type Mistake, type NewQuestion, type QuizHistory, type StudentPerformance } from './service.js';

export { curriculumTopicId, HISTORY_DAYS } from './service.js';
export { byImportance, SHORT_LIST, studyTopics } from './study.js';
export type { BankTopic } from './builder.js';
export type { ExamQuestion, WorkedExample, BankQuestion, FinishedQuiz, QuizStart, QuizTopic, TopicMarks, HistoryAttempt, Mistake, NewQuestion, QuizHistory, StudentPerformance } from './service.js';
export { QUIZ_LENGTH, STARTING_CONFIDENCE, STARTING_SUBJECT_SCORE } from './evaluator.js';

/**
 * Quizzes module: the question bank, adaptive quizzes, and the evaluator that owns every student's confidence
 * and subject averages. Nothing outside this module can change those numbers; others only read them through
 * this interface.
 */
export interface QuizzesApi {
  /** Average, per-subject scores, trend and last quiz for each student (nulls without quizzes), in every subject or only one. */
  performance(userIds: readonly string[], subject?: string | null): Promise<Map<string, StudentPerformance>>;
  /** Each student's marks per topic, in one subject or (null) in all. Students with none are left out. */
  topicMarks(userIds: readonly string[], subject: string | null): Promise<Map<string, TopicMarks[]>>;
  /** One student's finished quizzes (last 400 days), current numbers and per-topic accuracy. `topics` are those of their class. */
  history(userId: string, now: Date, level?: Level | null): Promise<QuizHistory>;
  /** The topics a student can be quizzed on (those with enough questions to fill a quiz). */
  topics(): Promise<readonly QuizTopic[]>;
  /** The quizzes these students finished on these topics since a moment. */
  finished(userIds: readonly string[], topicIds: readonly string[], since: Date): Promise<FinishedQuiz[]>;
  /** Starts a quiz a teacher chose for this student, on a topic of any class level. */
  start(userId: string, topicId: string, length?: number): Promise<QuizStart>;
  /** A question the student answered wrongly, for explaining it. Null unless they answered it, and got it wrong. */
  mistake(userId: string, quizId: string, position: number): Promise<Mistake | null>;
  /** Adds one approved question to the bank (and its topic if new). Repeating the same id changes nothing. */
  publishQuestion(question: NewQuestion): Promise<void>;
  /** Takes a question out of use without deleting it. Returns false when there is no such question. */
  retireQuestion(id: string): Promise<boolean>;
  /** The ids of the questions students can get, for each topic. */
  questionIds(topicIds: readonly string[]): Promise<Map<string, string[]>>;
  /** The questions students can get on one topic, with their answers. Never for students. */
  bank(topicId: string): Promise<BankQuestion[]>;
  /** A practice paper in one subject, spread over its topics, that avoids questions the student has seen. */
  examQuestions(userId: string, subject: string, levels: readonly Level[], count: number): Promise<ExamQuestion[]>;
  /** These questions with their answers, in the order asked for. Only for marking. */
  questionsById(ids: readonly string[]): Promise<ExamQuestion[]>;
  /** Number problems on a topic with their working, easiest first. */
  workedExamples(topicId: string, limit: number): Promise<WorkedExample[]>;
  /** What the student got wrong lately and has not got right since. */
  recentMistakes(userId: string, limit: number): Promise<Mistake[]>;
  /** Loads the built-in questions made from the curriculum notes. Quick when nothing changed. */
  syncBank(topics: readonly BankTopic[]): Promise<{ questions: number; changed: boolean }>;
}

export interface QuizzesModule {
  readonly api: QuizzesApi;
  registerRoutes(app: FastifyInstance): void;
}

const length = z.number().int().min(QUIZ_LENGTH).max(MAX_QUIZ_LENGTH).default(QUIZ_LENGTH);
const startBody = z.union([
  z.object({ topicId: z.string().min(1).max(100), length }),
  z.object({ subject: z.string().min(1).max(60), scope: z.enum(['class', 'stage']).default('class'), length }),
]);
const quizParams = z.object({ quizId: z.string().min(1).max(64) });

export function createQuizzes(deps: { db: Db; limiter: RateLimiter; guard: Guard }): QuizzesModule {
  const service = new QuizService(deps.db, deps.limiter);
  return {
    api: { performance: (ids, subject) => service.performance(ids, subject), topicMarks: (ids, subject) => service.topicMarks(ids, subject), history: (userId, now, level) => service.history(userId, now, level),
      topics: () => service.topics(),
      finished: (userIds, topicIds, since) => service.finished(userIds, topicIds, since),
      start: (userId, topicId, length) => service.start(userId, { topicId }, null, length),
      mistake: (userId, quizId, position) => service.mistake(userId, quizId, position),
      publishQuestion: (question) => service.publishQuestion(question),
      retireQuestion: (id) => service.retireQuestion(id),
      questionIds: (ids) => service.questionIds(ids),
      bank: (topicId) => service.bank(topicId),
      examQuestions: (userId, subject, levels, count) => service.examQuestions(userId, subject, levels, count),
      questionsById: (ids) => service.questionsById(ids),
      workedExamples: (topicId, limit) => service.workedExamples(topicId, limit),
      recentMistakes: (userId, limit) => service.recentMistakes(userId, limit),
      syncBank: (topics) => service.syncBank(topics),
    },
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };
      app.get('/api/quizzes/topics', student, async (request) => service.overview(principalOf(request).userId, principalOf(request).level));
      app.post('/api/quizzes', student, async (request) => {
        const body = parse(startBody, request.body);
        return service.start(principalOf(request).userId, body, principalOf(request).level, body.length);
      });
      app.get('/api/quizzes/current', student, async (request) => ({ quiz: await service.open(principalOf(request).userId) }));
      app.post('/api/quizzes/:quizId/finish', student, async (request) => {
        const { quizId } = parse(quizParams, request.params);
        return { result: await service.finishEarly(principalOf(request).userId, quizId) };
      });
      app.post('/api/quizzes/:quizId/answer', student, async (request) => {
        const params = parse(quizParams, request.params);
        const body = parse(answerBody, request.body);
        return service.answer(principalOf(request).userId, params.quizId, body);
      });
    },
  };
}
