/** What the API sends. Kept in step with apps/api by hand; the end-to-end check exercises every one of these. */
export type Role = 'student' | 'teacher' | 'admin';

export const LEVELS = ['jss1', 'jss2', 'jss3', 'ss1', 'ss2', 'ss3'] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_NAMES: Readonly<Record<Level, string>> = { jss1: 'JSS 1', jss2: 'JSS 2', jss3: 'JSS 3', ss1: 'SS 1', ss2: 'SS 2', ss3: 'SS 3' };

export interface User { id: string; name: string; email: string; role: Role; level: Level | null }

export type SignIn = { status: 'authenticated'; user: User } | { status: 'two_factor_required'; challengeId: string; expiresInSec: number };

export interface Subject { name: string; score: number; tried: boolean }
export interface FocusItem { id: string; topic: string; subject: string; minutes: number; done: boolean }
export interface DayMinutes { date: string; minutes: number }
export interface Practice { exam: 'WAEC' | 'BECE' | null; average: number | null; quizzes: number; quizzesNeeded: number; topicsPractised: number; topicsTotal: number }
export interface Dashboard {
  student: { name: string };
  streak: { days: number; deltaWeek: number };
  studyToday: { minutes: number; deltaMinutes: number };
  practice: Practice;
  confidence: { percent: number; delta: number; deltaLabel: string };
  focus: FocusItem[];
  subjects: Subject[];
  weekly: DayMinutes[];
}

export type Difficulty = 1 | 2 | 3;
export interface Topic { id: string; name: string; subject: string; subjectScore: number; tried: boolean }
export interface QuizOverview { confidence: { percent: number; delta: number; deltaLabel?: string }; topics: Topic[] }
export interface Question { id: string; number: number; difficulty: Difficulty; prompt: string; options: { id: string; text: string }[] }
export interface QuizStart { quizId: string; total: number; question: Question }
export interface QuizResult {
  correct: number;
  total: number;
  topic: string;
  review: { prompt: string; difficulty: Difficulty; correct: boolean; yourAnswer: string; correctAnswer: string; explanation: string }[];
  evaluation: { confidence: { before: number; after: number }; subject: { name: string; before: number | null; after: number }; reasons: string[] };
}
export interface AnswerOutcome { correct: boolean; correctOptionId: string; explanation: string; next: Question | null; result: QuizResult | null }

export interface Analytics {
  heatmap: { days: DayMinutes[] };
  weeks: { weekStart: string; minutes: number; avgScore: number | null; quizzes: number; current: boolean }[];
  months: { month: string; minutes: number; avgScore: number | null; current: boolean }[];
  subjects: { name: string; score: number; previous: number | null; minutes: number; tried: boolean }[];
  weakConcepts: { concept: string; subject: string; quizTopic: string | null; accuracy: number; attempts: number; trend: 'up' | 'down' | 'flat' }[];
  growth: { weekStart: string; confidence: number | null }[];
  practice: Practice;
}

export interface Availability { days: number[]; startTime: string; sessionMinutes: number }
export type PlanTask = { kind: 'learn' | 'revision'; minutes: number } | { kind: 'questions'; count: number; minutes: number };
export interface PlanSession { id: string; start: string; end: string; topicId: string; topic: string; subject: string; priority: 'high' | 'normal'; tasks: PlanTask[]; done: boolean }
export interface PlanDay { date: string; label: string; sessions: PlanSession[] }
export interface Plan { id: string; weekStart: string; summary: string; reasons: string[]; constraints: Availability; days: PlanDay[] }

export interface NoteSummary { id: string; title: string; preview: string; chars: number; updatedAt: string }
export interface Note { id: string; title: string; body: string; updatedAt: string }
export interface NoteList { notes: NoteSummary[]; limit: number }

export interface Deck { id: string; title: string; noteId: string | null; noteTitle: string | null; total: number; due: number; fresh: number }
export interface Card { id: string; front: string; back: string; quote: string | null; origin: 'ai' | 'basic' | 'you'; dueAt: string | null }
export interface StudyCard { id: string; front: string; back: string; quote: string | null; state: 'new' | 'due' }
export interface Made { deck: Deck | null; created: Card[]; dropped: number; duplicates: number; mode: 'ai' | 'basic' }

export interface Announcement { id: string; title: string; body: string; level: 'info' | 'important' }
