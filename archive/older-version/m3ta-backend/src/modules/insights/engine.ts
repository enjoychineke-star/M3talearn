import { STARTING_CONFIDENCE, STARTING_SUBJECT_SCORE, type HistoryAttempt, type QuizHistory } from '../quizzes/index.js';
import { addDays, endOfMonth, localDay, monthBack, mondayOf } from '../../platform/calendar.js';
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
 *   - predicted GPA: a simple estimate from average subject score and confidence. It is a guide, not a promise.
 */

export const GPA_SCALE = 5;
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
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** The estimate the dashboard and the forecast both start from. */
export const gpaFrom = (averageScore: number, confidence: number): number => round2(clamp(4.78 + 0.012 * (averageScore - 80) + 0.008 * (confidence - 82), 0, GPA_SCALE));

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
    this.subjects = [...new Set(h.topics.map((t) => t.subject))].sort();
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

  /** The subject's score at the end of `day`. Before the first quiz it is what the first quiz started from. */
  subjectAt(subject: string, day: string): number {
    const mine = this.attempts.filter((a) => a.subject === subject);
    let latest: Dated | undefined;
    for (const a of mine) if (a.day <= day) latest = a;
    if (latest) return latest.subjectAfter;
    const first = mine[0];
    if (first) return first.subjectBefore;
    return this.h.subjectScores[subject] ?? STARTING_SUBJECT_SCORE;
  }

  averageAt(day: string): number {
    if (this.subjects.length === 0) return STARTING_SUBJECT_SCORE;
    const total = this.subjects.reduce((sum, s) => sum + this.subjectAt(s, day), 0);
    return Math.round(total / this.subjects.length);
  }

  confidenceAt(day: string): number {
    let latest: Dated | undefined;
    for (const a of this.attempts) if (a.day <= day) latest = a;
    if (latest) return latest.confidenceAfter;
    const first = this.attempts[0];
    if (first) return first.confidenceBefore;
    return this.h.confidence ?? STARTING_CONFIDENCE;
  }

  gpaAt(day: string): number {
    return gpaFrom(this.averageAt(day), this.confidenceAt(day));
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

export interface DashboardOverview {
  student: { name: string };
  streak: { days: number; deltaWeek: number };
  studyToday: { minutes: number; deltaMinutes: number };
  predictedGpa: { value: number; scale: number; delta: number };
  confidence: { percent: number; delta: number; deltaLabel: string };
  focus: FocusItem[];
  subjects: Array<{ name: string; score: number }>;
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
function pickFocus(h: QuizHistory, t: Timeline, marks: ReadonlyMap<string, FocusMark>): FocusItem[] {
  const lastQuiz = new Map<string, Date>();
  for (const a of t.attemptsOn(t.today)) lastQuiz.set(a.topicId, a.finishedAt);
  return h.topics
    .map((topic) => {
      const score = t.subjectAt(topic.subject, addDays(t.today, -1));
      const earlier = t.percentsBefore(topic.id, t.today);
      return { topic, score, accuracy: earlier.length > 0 ? earlier.reduce((a, b) => a + b, 0) / earlier.length : -1 };
    })
    .sort((a, b) => a.score - b.score || a.accuracy - b.accuracy || a.topic.name.localeCompare(b.topic.name))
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
export function buildDashboard(h: QuizHistory, marks: ReadonlyMap<string, FocusMark>, name: string, clock: Clock, plan?: PlanInput): DashboardOverview {
  const t = new Timeline(h, clock, plan);
  const today = t.today;
  const streakNow = t.streakAt(today);
  return {
    student: { name },
    streak: { days: streakNow, deltaWeek: streakNow - t.streakAt(addDays(today, -7)) },
    studyToday: { minutes: t.minutesOn(today), deltaMinutes: t.minutesOn(today) - t.minutesOn(addDays(today, -1)) },
    predictedGpa: { value: t.gpaAt(today), scale: GPA_SCALE, delta: round2(t.gpaAt(today) - t.gpaAt(addDays(today, -30))) },
    confidence: { percent: t.confidenceAt(today), delta: t.confidenceAt(today) - t.confidenceAt(addDays(today, -7)), deltaLabel: 'since last week' },
    focus: plan && plan.today.length > 0 ? plannedFocus(plan.today) : pickFocus(h, t, marks),
    subjects: t.subjectNames.map((subject) => ({ name: subject, score: t.subjectAt(subject, today) })),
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
  weeks: Array<{ weekStart: string; minutes: number; avgScore: number; quizzes: number; current: boolean }>;
  months: Array<{ month: string; minutes: number; avgScore: number; current: boolean }>;
  subjects: Array<{ name: string; score: number; previous: number; minutes: number }>;
  weakConcepts: Array<{ concept: string; subject: string; quizTopic: string | null; accuracy: number; attempts: number; trend: Trend }>;
  growth: Array<{ weekStart: string; confidence: number }>;
  prediction: {
    scale: number;
    current: number;
    projected: number;
    low: number;
    high: number;
    horizonWeeks: number;
    series: Array<{ weekStart: string; gpa: number; low: number; high: number; forecast: boolean }>;
    basis: string[];
  };
}

const HEATMAP_WEEKS = 53;
const HORIZON_WEEKS = 8;

export function buildAnalytics(h: QuizHistory, clock: Clock, plan?: PlanInput): Analytics {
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
    score: t.subjectAt(name, today),
    previous: t.subjectAt(name, monthAgo),
    minutes: t.inRange(windowStart, today).filter((a) => a.subject === name).reduce((sum, a) => sum + a.minutes, 0),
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
  const growth = growthDays.map((w) => ({ weekStart: w.weekStart, confidence: t.confidenceAt(w.end) }));

  // Prediction: where the GPA estimate has been, and where the recent direction would take it.
  const gpaNow = t.gpaAt(today);
  const actual = growthDays.slice(4).map((w) => ({ weekStart: w.weekStart, gpa: t.gpaAt(w.end), low: t.gpaAt(w.end), high: t.gpaAt(w.end), forecast: false }));
  const gpaFourWeeksAgo = t.gpaAt(growthDays[7]?.end ?? today);
  const slope = clamp((gpaNow - gpaFourWeeksAgo) / 4, -0.05, 0.05);
  const recent = h.attempts.filter((a) => localDay(a.finishedAt, clock.timeZone) >= addDays(today, -56)).length;
  const sparse = recent < 3;
  const series: Analytics['prediction']['series'] = [...actual];
  for (let w = 1; w <= HORIZON_WEEKS; w += 1) {
    const gpa = clamp(gpaNow + slope * w, 0, GPA_SCALE);
    const spread = (0.04 + 0.012 * w) * (sparse ? 2 : 1);
    series.push({ weekStart: addDays(thisMonday, 7 * w), gpa: round2(gpa), low: round2(clamp(gpa - spread, 0, GPA_SCALE)), high: round2(clamp(gpa + spread, 0, GPA_SCALE)), forecast: true });
  }
  const end = series[series.length - 1] ?? { gpa: gpaNow, low: gpaNow, high: gpaNow };

  const confidenceNow = growth[11]?.confidence ?? STARTING_CONFIDENCE;
  const confidenceSlope = (confidenceNow - (growth[7]?.confidence ?? confidenceNow)) / 4;
  const weeklyHours = Math.round(((t.minutesBetween(windowStart, today) / 30) * 7 / 60) * 10) / 10;
  const weakest = [...subjects].sort((a, b) => a.score - b.score)[0];
  const basis: string[] = [];
  if (sparse) basis.push('You have finished very few quizzes recently, so this is a rough estimate with a wide range. It sharpens with every quiz you take.');
  basis.push(`Your confidence has moved ${confidenceSlope >= 0 ? 'up' : 'down'} by about ${Math.abs(Math.round(confidenceSlope * 10) / 10)} points a week over the last month.`);
  basis.push(`You are studying about ${weeklyHours} hours a week in quizzes, which the forecast assumes you keep up.`);
  if (weakest) {
    const lift = round2(0.012 * ((75 - weakest.score) / subjects.length));
    basis.push(weakest.score < 75
      ? `${weakest.name} (${weakest.score}%) is your weakest subject. Lifting it to 75% would add about +${lift.toFixed(2)} to the forecast.`
      : `${weakest.name} is your lowest subject at ${weakest.score}%, and it is already above 75%, so no single subject is holding the forecast back.`);
  }

  return {
    heatmap: { days: heatmap },
    weeks,
    months,
    subjects,
    weakConcepts,
    growth,
    prediction: { scale: GPA_SCALE, current: gpaNow, projected: end.gpa, low: end.low, high: end.high, horizonWeeks: HORIZON_WEEKS, series, basis },
  };
}
