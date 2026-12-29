import { SHORT_LIST, STARTING_CONFIDENCE, STARTING_SUBJECT_SCORE, studyTopics, type HistoryAttempt, type QuizHistory } from '../quizzes/index.js';
import { addDays, endOfMonth, localDay, monthBack, mondayOf } from '../../platform/calendar.js';
import { examFor, type Level } from '../../platform/levels.js';
import type { PlannedSession } from '../planner/index.js';

/**
 * Turns a student's quiz history into the numbers on the dashboard and the analytics page. Pure functions: give
 * them a history, a clock and a time zone and they always return the same thing, so they are easy to test.
 *
 * What the numbers mean:
 *   - study minutes: for each day, the larger of the quiz time (each finished quiz counts 1 to 45 minutes) and the planned
 *     minutes of the study-plan sessions the student ticked off. The larger, not the sum, because a planned hour
 *     usually includes the quiz taken inside it;
 *   - streak: consecutive days with study minutes (today may still be empty without breaking it). Ticking a session is
 *     the student's own word, so the streak can be nudged by hand;
 *   - confidence and subject scores in the past: rebuilt from what each quiz recorded before and after;
 *   - exam practice: the average of the latest quizzes and how many topics have been practised. It describes practice
 *     done, and is never a predicted grade.
 */

/** No average is shown before this many quizzes: one lucky quiz says nothing. */
const PRACTICE_MIN_QUIZZES = 5;
const PRACTICE_WINDOW = 10;
const MAX_QUIZ_MINUTES = 45;

export interface Clock {
  readonly now: Date;
  readonly timeZone: string;
}

interface Dated extends HistoryAttempt {
  readonly day: string;
  readonly minutes: number;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** What the planner knows about this student: today's sessions, and the planned minutes of ticked sessions per day. */
export interface PlanInput {
  readonly today: readonly PlannedSession[];
  readonly doneMinutes: ReadonlyMap<string, number>;
}

/** Everything about one student's past, indexed by calendar day. */
class Timeline {
  readonly today: string;
  private readonly attempts: Dated[];
  private readonly minutesByDay = new Map<string, number>();
  private readonly active = new Set<string>();
  private readonly subjects: string[];

  constructor(private readonly h: QuizHistory, clock: Clock, plan?: PlanInput) {
    this.today = localDay(clock.now, clock.timeZone);
    this.attempts = h.attempts.map((a) => ({
      ...a,
      day: localDay(a.finishedAt, clock.timeZone),
      minutes: clamp(Math.round((a.finishedAt.getTime() - a.startedAt.getTime()) / 60_000), 1, MAX_QUIZ_MINUTES),
    }));
    for (const a of this.attempts) {
      this.minutesByDay.set(a.day, (this.minutesByDay.get(a.day) ?? 0) + a.minutes);
      this.active.add(a.day);
    }
    for (const [day, planned] of plan?.doneMinutes ?? []) {
      if (day > this.today || planned <= 0) continue;
      this.minutesByDay.set(day, Math.max(this.minutesByDay.get(day) ?? 0, planned));
      this.active.add(day);
    }
    this.subjects = shownSubjects(h);
  }

  get subjectNames(): readonly string[] {
    return this.subjects;
  }

  minutesOn(day: string): number {
    return clamp(this.minutesByDay.get(day) ?? 0, 0, 1440);
  }

  minutesBetween(from: string, to: string): number {
    let total = 0;
    for (const [day, minutes] of this.minutesByDay) if (day >= from && day <= to) total += minutes;
    return total;
  }

  quizzesBetween(from: string, to: string): number {
    return this.attempts.filter((a) => a.day >= from && a.day <= to).length;
  }

  /** Percent scores of quizzes on a topic finished before `day`, oldest first. */
  percentsBefore(topicId: string, day: string): number[] {
    return this.attempts.filter((a) => a.topicId === topicId && a.day < day).map((a) => a.percent);
  }

  attemptsOn(day: string): readonly Dated[] {
    return this.attempts.filter((a) => a.day === day);
  }

  inRange(from: string, to: string): readonly Dated[] {
    return this.attempts.filter((a) => a.day >= from && a.day <= to);
  }

  /** The subject's score at the end of `day`, or null if the student had not been quizzed on it by then. */
  subjectAt(subject: string, day: string): number | null {
    const mine = this.attempts.filter((a) => a.subject === subject);
    let latest: Dated | undefined;
    for (const a of mine) if (a.day <= day) latest = a;
    if (latest) return latest.subjectAfter;
    const first = mine[0];
    if (first) return first.subjectBefore;
    return this.h.subjectScores[subject] ?? null;
  }

  /** Across the subjects tried by then. Null before the first quiz. */
  averageAt(day: string): number | null {
    const scores = this.subjects.map((s) => this.subjectAt(s, day)).filter((s) => s !== null);
    return scores.length === 0 ? null : Math.round(scores.reduce((sum, s) => sum + s, 0) / scores.length);
  }

  confidenceAt(day: string): number {
    let latest: Dated | undefined;
    for (const a of this.attempts) if (a.day <= day) latest = a;
    if (latest) return latest.confidenceAfter;
    const first = this.attempts[0];
    if (first) return first.confidenceBefore;
    return this.h.confidence ?? STARTING_CONFIDENCE;
  }

  startedBy(day: string): boolean {
    return this.attempts.some((a) => a.day <= day);
  }

  /** Whether the student has finished a quiz in this subject. Until then its score is only a starting point. */
  tried(subject: string): boolean {
    return this.h.subjectScores[subject] !== undefined || this.attempts.some((a) => a.subject === subject);
  }

  streakAt(day: string): number {
    let d = this.active.has(day) ? day : addDays(day, -1);
    let n = 0;
    while (this.active.has(d)) {
      n += 1;
      d = addDays(d, -1);
    }
    return n;
  }
}

/* ======================================================================
   Dashboard
   ====================================================================== */

export interface FocusItem {
  id: string;
  topic: string;
  subject: string;
  minutes: number;
  done: boolean;
}

/** How many subjects a page has room for. */
const SUBJECTS_SHOWN = 8;

/** The subjects to show, A to Z. With more than fit: every one the student has tried, then the core ones, then the rest. */
function shownSubjects(h: QuizHistory): string[] {
  const all = [...new Set(h.topics.map((t) => t.subject))].sort();
  if (all.length <= SUBJECTS_SHOWN) return all;
  const tried = all.filter((s) => h.subjectScores[s] !== undefined);
  const core = ['English Language', 'Mathematics'].filter((s) => all.includes(s));
  const order = [...new Set([...tried, ...core, ...all])];
  return order.slice(0, Math.max(SUBJECTS_SHOWN, tried.length)).sort();
}

/** How exam practice is going. `average` stays null until there are enough quizzes to mean something. */
export interface Practice {
  exam: 'WAEC' | 'BECE' | null;
  average: number | null;
  quizzes: number;
  quizzesNeeded: number;
  topicsPractised: number;
  topicsTotal: number;
}

function practiceOf(h: QuizHistory, level: Level | null): Practice {
  const latest = h.attempts.slice(-PRACTICE_WINDOW).map((a) => a.percent);
  return {
    exam: examFor(level),
    average: h.attempts.length >= PRACTICE_MIN_QUIZZES ? Math.round(latest.reduce((a, b) => a + b, 0) / latest.length) : null,
    quizzes: h.attempts.length,
    quizzesNeeded: PRACTICE_MIN_QUIZZES,
    topicsPractised: h.topics.filter((t) => (h.answers[t.id]?.total ?? 0) > 0).length,
    topicsTotal: h.topics.length,
  };
}

export interface DashboardOverview {
  student: { name: string };
  streak: { days: number; deltaWeek: number };
  studyToday: { minutes: number; deltaMinutes: number };
  practice: Practice;
  confidence: { percent: number; delta: number; deltaLabel: string };
  focus: FocusItem[];
  /** `score` means nothing until `tried` is true. */
  subjects: Array<{ name: string; score: number; tried: boolean }>;
  weekly: Array<{ date: string; minutes: number }>;
}

const FOCUS_COUNT = 3;

/** A tick or un-tick made by hand. A quiz finished after it counts as newer and ticks the topic. */
export interface FocusMark {
  readonly done: boolean;
  readonly at: Date;
}

/** The sessions planned for today, as the focus list. Ticking is the planner's own state. */
function plannedFocus(sessions: readonly PlannedSession[]): FocusItem[] {
  return sessions.slice(0, FOCUS_COUNT).map((s) => ({ id: s.id, topic: s.topic, subject: s.subject, minutes: s.minutes, done: s.done }));
}

/**
 * Today's three practice topics: the weakest subjects first, and topics never tried before ones already tried.
 * The choice only looks at what happened before today, so the list does not reshuffle as the student finishes quizzes.
 */
function pickFocus(h: QuizHistory, t: Timeline, marks: ReadonlyMap<string, FocusMark>, level: Level | null): FocusItem[] {
  const long = h.topics.length > SHORT_LIST;
  const subjects = new Set<string>();
  const lastQuiz = new Map<string, Date>();
  for (const a of t.attemptsOn(t.today)) lastQuiz.set(a.topicId, a.finishedAt);
  return studyTopics(h, level)
    .map((topic) => {
      const score = t.subjectAt(topic.subject, addDays(t.today, -1)) ?? STARTING_SUBJECT_SCORE;
      const earlier = t.percentsBefore(topic.id, t.today);
      return { topic, score, accuracy: earlier.length > 0 ? earlier.reduce((a, b) => a + b, 0) / earlier.length : -1 };
    })
    .sort((a, b) => a.score - b.score || (long ? 0 : a.accuracy - b.accuracy || a.topic.name.localeCompare(b.topic.name)))
    // With every subject on the list, three topics from one of them would crowd out the rest.
    .filter((x) => !long || (!subjects.has(x.topic.subject) && subjects.add(x.topic.subject)))
    .slice(0, FOCUS_COUNT)
    .map(({ topic, score }) => ({
      id: topic.id,
      topic: topic.name,
      subject: topic.subject,
      minutes: score < 70 ? 45 : 30,
      done: isDone(marks.get(topic.id), lastQuiz.get(topic.id)),
    }));
}

/** Whichever happened last wins: finishing a quiz on the topic, or the student's own tick. */
function isDone(mark: FocusMark | undefined, quizAt: Date | undefined): boolean {
  if (mark && (!quizAt || mark.at.getTime() > quizAt.getTime())) return mark.done;
  return quizAt !== undefined;
}

/**
 * With a plan, today's focus is the sessions planned for today. Without one it falls back to the weakest topics.
 */
export function buildDashboard(h: QuizHistory, marks: ReadonlyMap<string, FocusMark>, name: string, clock: Clock, plan?: PlanInput, level: Level | null = null): DashboardOverview {
  const t = new Timeline(h, clock, plan);
  const today = t.today;
  const streakNow = t.streakAt(today);
  return {
    student: { name },
    streak: { days: streakNow, deltaWeek: streakNow - t.streakAt(addDays(today, -7)) },
    studyToday: { minutes: t.minutesOn(today), deltaMinutes: t.minutesOn(today) - t.minutesOn(addDays(today, -1)) },
    practice: practiceOf(h, level),
    confidence: { percent: t.confidenceAt(today), delta: t.confidenceAt(today) - t.confidenceAt(addDays(today, -7)), deltaLabel: 'since last week' },
    focus: plan && plan.today.length > 0 ? plannedFocus(plan.today) : pickFocus(h, t, marks, level),
    subjects: t.subjectNames.map((subject) => ({ name: subject, score: t.subjectAt(subject, today) ?? STARTING_SUBJECT_SCORE, tried: t.tried(subject) })),
    weekly: Array.from({ length: 7 }, (_, i) => {
      const date = addDays(today, i - 6);
      return { date, minutes: t.minutesOn(date) };
    }),
  };
}

/* ======================================================================
   Analytics
   ====================================================================== */

type Trend = 'up' | 'down' | 'flat';

export interface Analytics {
  heatmap: { days: Array<{ date: string; minutes: number }> };
  weeks: Array<{ weekStart: string; minutes: number; avgScore: number | null; quizzes: number; current: boolean }>;
  months: Array<{ month: string; minutes: number; avgScore: number | null; current: boolean }>;
  subjects: Array<{ name: string; score: number; previous: number | null; minutes: number; tried: boolean }>;
  weakConcepts: Array<{ concept: string; subject: string; quizTopic: string | null; accuracy: number; attempts: number; trend: Trend }>;
  /** Null for weeks before the first quiz: the starting confidence is a guess, not something the student did. */
  growth: Array<{ weekStart: string; confidence: number | null }>;
  practice: Practice;
}

const HEATMAP_WEEKS = 53;

export function buildAnalytics(h: QuizHistory, clock: Clock, plan?: PlanInput, level: Level | null = null): Analytics {
  const t = new Timeline(h, clock, plan);
  const today = t.today;
  const thisMonday = mondayOf(today);
  const upTo = (day: string): string => (day < today ? day : today);

  // A year of days, in whole weeks back to a Monday.
  const first = addDays(thisMonday, -7 * (HEATMAP_WEEKS - 1));
  const heatmap: Analytics['heatmap']['days'] = [];
  for (let day = first; day <= today; day = addDays(day, 1)) heatmap.push({ date: day, minutes: t.minutesOn(day) });

  const weeks = Array.from({ length: 8 }, (_, i) => {
    const start = addDays(thisMonday, -7 * (7 - i));
    const end = upTo(addDays(start, 6));
    return { weekStart: start, minutes: t.minutesBetween(start, end), avgScore: t.averageAt(end), quizzes: t.quizzesBetween(start, end), current: i === 7 };
  });

  const months = Array.from({ length: 6 }, (_, i) => {
    const key = monthBack(today, 5 - i);
    const end = upTo(endOfMonth(`${key}-01`));
    return { month: key, minutes: t.minutesBetween(`${key}-01`, end), avgScore: t.averageAt(end), current: i === 5 };
  });

  const monthAgo = addDays(today, -30);
  const windowStart = addDays(today, -29);
  const subjects = t.subjectNames.map((name) => ({
    name,
    score: t.subjectAt(name, today) ?? STARTING_SUBJECT_SCORE,
    previous: t.subjectAt(name, monthAgo),
    minutes: t.inRange(windowStart, today).filter((a) => a.subject === name).reduce((sum, a) => sum + a.minutes, 0),
    tried: t.tried(name),
  }));

  const weakConcepts: Analytics['weakConcepts'] = h.topics
    .flatMap((topic) => {
      const stat = h.answers[topic.id];
      if (!stat || stat.total === 0) return [];
      const percents = h.attempts.filter((a) => a.topicId === topic.id).map((a) => a.percent);
      let trend: Trend = 'flat';
      const latest = percents[percents.length - 1];
      const earlier = percents.slice(Math.max(0, percents.length - 4), percents.length - 1);
      if (latest !== undefined && earlier.length > 0) {
        const diff = latest - earlier.reduce((a, b) => a + b, 0) / earlier.length;
        trend = diff >= 5 ? 'up' : diff <= -5 ? 'down' : 'flat';
      }
      return [{ concept: topic.name, subject: topic.subject, quizTopic: topic.name, accuracy: Math.round((stat.correct / stat.total) * 100), attempts: stat.total, trend }];
    })
    .sort((a, b) => a.accuracy - b.accuracy || a.concept.localeCompare(b.concept))
    .slice(0, 7);

  const growthDays = Array.from({ length: 12 }, (_, i) => {
    const start = addDays(thisMonday, -7 * (11 - i));
    return { weekStart: start, end: upTo(addDays(start, 6)) };
  });
  const growth = growthDays.map((w) => ({ weekStart: w.weekStart, confidence: t.startedBy(w.end) ? t.confidenceAt(w.end) : null }));

  return {
    heatmap: { days: heatmap },
    weeks,
    months,
    subjects,
    weakConcepts,
    growth,
    practice: practiceOf(h, level),
  };
}
