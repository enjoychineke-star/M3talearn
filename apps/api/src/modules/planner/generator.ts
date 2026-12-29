import { addDays, localDay, localMinutes, mondayOf } from '../../platform/calendar.js';

/**
 * Builds a student's week. Pure: the same inputs always give the same plan, so it is easy to test.
 * It is rule-based, not an AI:
 *   - topics are weighted by how weak they are (the subject's score, and the topic's own accuracy once there are enough answers);
 *   - no topic lands on two days in a row when it can be avoided;
 *   - every session is questions plus revision (plus a short learning block in long sessions);
 *   - only days still ahead are scheduled, and a late Sunday rolls to next week.
 */

export type Task =
  | { kind: 'learn'; minutes: number }
  | { kind: 'questions'; count: number; minutes: number }
  | { kind: 'revision'; minutes: number };

export interface Constraints {
  readonly days: readonly number[];
  readonly startTime: string;
  readonly sessionMinutes: 45 | 60 | 90;
}

export interface TopicInfo {
  readonly id: string;
  readonly name: string;
  readonly subject: string;
}

export interface GenerateInput {
  readonly constraints: Constraints;
  readonly variation: number;
  readonly now: Date;
  readonly timeZone: string;
  readonly topics: readonly TopicInfo[];
  /** Current score per subject; a subject with no quiz yet counts as `defaultScore`. */
  readonly subjectScores: Readonly<Record<string, number>>;
  readonly defaultScore: number;
  /** Answers given per topic, for weighting within a subject. */
  readonly topicAnswers: Readonly<Record<string, { correct: number; total: number }>>;
  /** Days that already have a session which must be kept (done earlier today), so nothing new is put there. */
  readonly occupiedDays?: readonly string[];
}

export interface PlannedSession {
  readonly start: string;
  readonly end: string;
  readonly topic: TopicInfo;
  readonly priority: 'high' | 'normal';
  readonly tasks: readonly Task[];
  readonly minutes: number;
}

export interface GeneratedPlan {
  readonly weekStart: string;
  readonly summary: string;
  readonly reasons: readonly string[];
  readonly constraints: Constraints;
  readonly days: ReadonlyArray<{ date: string; label: string; sessions: readonly PlannedSession[] }>;
}

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

const SHAPES: Readonly<Record<45 | 60 | 90, readonly Task[]>> = {
  45: [{ kind: 'questions', count: 8, minutes: 25 }, { kind: 'revision', minutes: 20 }],
  60: [{ kind: 'questions', count: 10, minutes: 30 }, { kind: 'revision', minutes: 30 }],
  90: [{ kind: 'learn', minutes: 20 }, { kind: 'questions', count: 15, minutes: 40 }, { kind: 'revision', minutes: 30 }],
};

/** Answers needed on a topic before its own accuracy counts alongside the subject score. */
const MIN_TOPIC_ANSWERS = 5;

const pad = (n: number): string => String(n).padStart(2, '0');
export const toMinutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const fromMinutes = (minutes: number): string => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Splits `total` sessions across topics in proportion to weight; every topic gets one when there are enough to go round. */
export function allocate(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0 || sum <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (w / sum) * total);
  const counts = raw.map((r) => Math.floor(r));
  const left = total - counts.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || (weights[b.i] ?? 0) - (weights[a.i] ?? 0));
  for (let k = 0; k < left; k++) {
    const target = order[k % order.length];
    if (target) counts[target.i] = (counts[target.i] ?? 0) + 1;
  }
  if (total >= weights.length) {
    for (let i = 0; i < counts.length; i++) {
      if ((counts[i] ?? 0) > 0) continue;
      let biggest = 0;
      for (let j = 1; j < counts.length; j++) if ((counts[j] ?? 0) >= (counts[biggest] ?? 0)) biggest = j;
      counts[biggest] = (counts[biggest] ?? 0) - 1;
      counts[i] = 1;
    }
  }
  return counts;
}

/** One topic from each subject in turn, so a short week still touches every subject it can. */
export function mixSubjects(topics: readonly TopicInfo[]): TopicInfo[] {
  const turn = new Map<string, number>();
  return topics
    .map((topic) => {
      const n = turn.get(topic.subject) ?? 0;
      turn.set(topic.subject, n + 1);
      return { topic, n };
    })
    .sort((a, b) => a.n - b.n)
    .map((x) => x.topic);
}

/** Orders sessions so a topic never repeats back to back unless nothing else is left, and comes round again as late as it can. */
export function sequence(counts: readonly number[]): number[] {
  const remaining = [...counts];
  const total = remaining.reduce((a, b) => a + b, 0);
  const out: number[] = [];
  const lastAt = counts.map(() => -1);
  let previous = -1;
  for (let n = 0; n < total; n++) {
    let best = -1;
    const othersLeft = remaining.some((r, j) => j !== previous && r > 0);
    for (let i = 0; i < remaining.length; i++) {
      const left = remaining[i] ?? 0;
      if (left === 0 || (i === previous && othersLeft)) continue;
      const most = remaining[best] ?? 0;
      if (best === -1 || left > most || (left === most && (lastAt[i] ?? -1) < (lastAt[best] ?? -1))) best = i;
    }
    out.push(best);
    remaining[best] = (remaining[best] ?? 0) - 1;
    lastAt[best] = n;
    previous = best;
  }
  return out;
}

export function generatePlan(input: GenerateInput): GeneratedPlan {
  const { constraints, topics } = input;
  const shape = SHAPES[constraints.sessionMinutes];
  const startMinutes = toMinutes(constraints.startTime);
  const today = localDay(input.now, input.timeZone);
  const nowMinutes = localMinutes(input.now, input.timeZone);
  const occupied = new Set(input.occupiedDays ?? []);

  const slotsIn = (weekStart: string): Array<{ date: string }> => {
    const slots: Array<{ date: string }> = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(weekStart, i);
      if (!constraints.days.includes(i + 1) || date < today || occupied.has(date)) continue;
      if (date === today && nowMinutes >= startMinutes) continue;
      slots.push({ date });
    }
    return slots;
  };

  let weekStart = mondayOf(today);
  let slots = slotsIn(weekStart);
  if (slots.length === 0 && topics.length > 0) {
    // Nothing left this week: plan next week instead, with no days to keep.
    weekStart = addDays(weekStart, 7);
    slots = slotsIn(weekStart);
  }

  const score = (subject: string): number => input.subjectScores[subject] ?? input.defaultScore;
  // "Regenerate" rotates which equally weak topic is served first, so the week comes out different.
  const shift = topics.length === 0 ? 0 : ((input.variation % topics.length) + topics.length) % topics.length;
  const mixed = mixSubjects(topics);
  const ordered = [...mixed.slice(shift), ...mixed.slice(0, shift)];
  const weakness = (topic: TopicInfo): number => {
    const answers = input.topicAnswers[topic.id];
    const own = answers && answers.total >= MIN_TOPIC_ANSWERS ? (answers.correct / answers.total) * 100 : null;
    return own === null ? score(topic.subject) : (score(topic.subject) + own) / 2;
  };
  const subjects = [...new Set(topics.map((t) => t.subject))].sort((a, b) => score(a) - score(b) || a.localeCompare(b));
  // Only subjects with a real score can be called weak or strong, and only against each other.
  const tried = subjects.filter((s) => input.subjectScores[s] !== undefined);
  const lowest = tried[0];
  const highest = tried[tried.length - 1];
  const weakest = lowest !== undefined && highest !== undefined && score(lowest) < score(highest) ? lowest : null;
  const order = sequence(allocate(slots.length, ordered.map((t) => Math.max(5, 100 - weakness(t)))));

  const byDate = new Map<string, PlannedSession>();
  slots.forEach((slot, index) => {
    const topic = ordered[order[index] ?? 0];
    if (!topic) return;
    byDate.set(slot.date, {
      start: fromMinutes(startMinutes),
      end: fromMinutes(startMinutes + constraints.sessionMinutes),
      topic,
      priority: topic.subject === weakest ? 'high' : 'normal',
      tasks: shape.map((t) => ({ ...t })),
      minutes: constraints.sessionMinutes,
    });
  });

  const days = DAY_NAMES.map((label, i) => {
    const date = addDays(weekStart, i);
    const session = byDate.get(date);
    return { date, label, sessions: session ? [session] : [] };
  });
  const planned = days.flatMap((d) => d.sessions);
  const weakSessions = planned.filter((s) => s.priority === 'high').length;
  const strongSessions = planned.filter((s) => s.topic.subject === highest).length;
  const revision = shape.find((t) => t.kind === 'revision')?.minutes ?? 0;
  const backToBack = planned.some((s, i) => i > 0 && planned[i - 1]?.topic.id === s.topic.id);
  const restDays = days.filter((d) => d.date >= today && d.sessions.length === 0 && !occupied.has(d.date)).length;

  const reasons: string[] = [];
  if (planned.length > 0) {
    if (lowest === undefined || highest === undefined) {
      reasons.push('You have not taken a quiz yet, so your time is shared between your subjects. Take a few, and your next plan can give more time where you need it.');
    } else if (weakest !== null) {
      reasons.push(`${weakest} is your weakest subject (${score(weakest)}%), so it gets ${weakSessions} of your ${plural(planned.length, 'session', 'sessions')}.`);
      if (strongSessions > 0) reasons.push(`${highest} is your strongest (${score(highest)}%), so ${plural(strongSessions, 'session keeps', 'sessions keep')} it sharp without taking time from ${weakest}.`);
    } else if (tried.length > 1) {
      reasons.push(`Your subjects are level at ${score(lowest)}%, so ${plural(planned.length, 'session is', 'sessions are')} shared between them, and the topics you have found hardest come first.`);
    } else {
      reasons.push(`${lowest} is the only subject you have taken a quiz in (${score(lowest)}%). The topics you have found hardest come first.`);
    }
    const untried = subjects.length - tried.length;
    if (tried.length > 0 && untried > 0) reasons.push(`You have not taken a quiz in ${plural(untried, 'other subject', 'other subjects')} yet. Try one, and your next plan will fit you better.`);
    reasons.push(`Each session ends with ${revision} minutes of revision. Reviewing on the same day is what makes a topic stick.`);
    if (!backToBack && planned.length > 1) reasons.push('No topic appears on two days in a row, so you get a day to forget a little and recall it harder.');
    if (restDays > 0) reasons.push(`${plural(restDays, 'day is', 'days are')} left free for rest or catching up.`);
  }
  const summary = planned.length === 0
    ? 'There are no study days left in this week for the times you picked.'
    : `${plural(planned.length, 'session', 'sessions')} of ${constraints.sessionMinutes} minutes, starting at ${constraints.startTime}.`;
  return { weekStart, summary, reasons, constraints, days };
}
