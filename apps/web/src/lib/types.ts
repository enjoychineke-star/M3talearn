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

export interface ClassInfo { id: string; name: string; subject: string; studentCount: number }
export interface TopicHeadline { name: string; average: number; belowCount: number }
export interface ClassStudent {
  id: string;
  name: string;
  average: number | null;
  weakestTopic: string | null;
  trend: 'up' | 'down' | 'flat';
  lastActiveDays: number | null;
  status: 'on_track' | 'attention' | 'inactive' | 'new';
  reason: string | null;
}
export interface ClassDetail {
  id: string;
  name: string;
  subject: string;
  code: string;
  createdAt: string;
  summary: { studentCount: number; minForStats: number; classAverage: number | null; weakTopic: TopicHeadline | null; strongTopic: TopicHeadline | null };
  topics: (TopicHeadline & { attempted: number })[];
  students: ClassStudent[];
}
export type AssignmentStatus = 'todo' | 'missing' | 'done' | 'late';
/** Best score since the quiz was set, and when it was first done. */
interface Outcome { status: AssignmentStatus; score: { correct: number; total: number } | null; doneAt: string | null }
export interface ClassAssignment { id: string; topic: string; subject: string; note: string; dueAt: string; open: boolean; done: number; students: number }
export interface AssignmentDetail { id: string; students: ({ id: string; name: string } & Outcome)[] }
export interface TopicChoice { id: string; name: string; subject: string; level: string | null }
/** A quiz set for this student. `ready` is false when too few of its questions are left. */
export interface SetQuiz extends Outcome { id: string; className: string; teacherName: string; topic: string; subject: string; note: string; dueAt: string; ready: boolean }

export interface JoinedClass { id: string; name: string; subject: string; teacherName: string; joinedAt: string }
export interface ClassPreview { name: string; subject: string; teacherName: string; studentCount: number }
/** What a form teacher's class is filed under. */
export const ALL_SUBJECTS = 'All subjects';

export interface Curriculum { levels: { id: Level; name: string }[]; subjects: { id: string; name: string }[] }
export interface TopicCoverage { topicId: string; name: string; subject: string; level: string; questions: number; pending: number; toCheck: number; quizReady: boolean }
export type DraftStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';
export interface NumericCheck { expression: string; decimalPlaces: number }
/** A question as staff see it: the correct answer is first. */
export interface QuestionText { difficulty: Difficulty; prompt: string; options: string[]; explanation: string }
export interface Draft extends QuestionText {
  id: string;
  numeric: NumericCheck | null;
  check: { status: 'passed' | 'unchecked' | 'failed'; note: string };
  source: 'ai' | 'teacher';
  status: DraftStatus;
  reviewNote: string;
}
export interface DraftPage { drafts: Draft[]; page: number; pages: number; total: number }
export interface StarterQuestion extends QuestionText { id: string; checked: boolean }

export type PlanName = 'free' | 'pro' | 'school' | 'campus';
export interface Page<T> { items: T[]; total: number; page: number; pageSize: number }
export interface SchoolOption { id: string; name: string }
export interface AdminOverview { currency: string; schools: { total: number; active: number }; teachers: { total: number; active: number }; students: { total: number; activeThisWeek: number }; mrrCents: number }
export interface AdminSchool { id: string; name: string; city: string; country: string; plan: PlanName; status: 'active' | 'trial' | 'suspended'; seats: number; teachers: number; students: number; avgScore: number | null; createdAt: string }
export interface AdminTeacher { id: string; name: string; school: string; classes: number; students: number; lastActiveDays: number; status: 'active' | 'suspended' }
export interface AdminStudent { id: string; name: string; school: string | null; grade: string; average: number | null; lastActiveDays: number; plan: PlanName; status: 'active' | 'suspended' }
export interface AdminSubscription { id: string; subscriber: string; type: 'school' | 'student'; plan: PlanName; seats: number; amountCents: number; status: string; renewsAt: string | null }
export interface AdminRevenue { currency: string; months: { month: string; label: string; amountCents: number }[]; byPlan: { plan: PlanName; label: string; amountCents: number; subscribers: number }[]; mrrCents: number; arrCents: number; arpuCents: number; growthPct: number; churnPct: number; pastDueCount: number; atRiskCents: number }
export interface AdminReport { title: string; columns: string[]; rows: (string | number)[][]; generatedAt: string }
export interface AdminAnnouncement { id: string; title: string; body: string; audienceLabel: string; level: 'info' | 'important'; status: 'live' | 'withdrawn'; createdAt: string; createdBy: string; reach: number }
export interface Announcement { id: string; title: string; body: string; level: 'info' | 'important' }
