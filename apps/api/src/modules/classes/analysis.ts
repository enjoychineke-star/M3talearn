import type { StudentPerformance, TopicMarks } from '../quizzes/index.js';

/** What a teacher sees about a class. Computed from the members' real quiz history; never stored. */
export const MIN_FOR_STATS = 3;
export const ATTENTION_BELOW = 55;
export const INACTIVE_DAYS = 7;
export const WEAK_BELOW = 60;

export interface MemberInput {
  readonly id: string;
  readonly name: string;
  readonly joinedAt: Date;
  readonly performance: StudentPerformance | undefined;
  readonly topics: readonly TopicMarks[];
}

export interface TopicHeadline {
  name: string;
  average: number;
  belowCount: number;
}

export interface TopicRow extends TopicHeadline {
  /** How many of the class have taken a quiz on it. */
  attempted: number;
}

export interface StudentRow {
  id: string;
  name: string;
  average: number | null;
  weakestTopic: string | null;
  trend: 'up' | 'down' | 'flat';
  lastActiveDays: number | null;
  status: 'on_track' | 'attention' | 'inactive' | 'new';
  reason: string | null;
}

export interface ClassAnalysis {
  summary: {
    studentCount: number;
    minForStats: number;
    classAverage: number | null;
    weakTopic: TopicHeadline | null;
    strongTopic: TopicHeadline | null;
  };
  topics: TopicRow[];
  students: StudentRow[];
}

const DAY_MS = 86_400_000;
const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

export function analyseClass(members: readonly MemberInput[], now: Date): ClassAnalysis {
  const enough = members.length >= MIN_FOR_STATS;

  // Topic breakdown: one row per topic any member has taken a quiz on. Every student counts once, however many quizzes they took.
  const byTopic = new Map<string, { name: string; scores: number[] }>();
  for (const m of members) {
    for (const t of m.topics) {
      const row = byTopic.get(t.id) ?? { name: t.name, scores: [] };
      row.scores.push((t.correct / t.total) * 100);
      byTopic.set(t.id, row);
    }
  }
  const topics: TopicRow[] = [...byTopic.values()].map(({ name, scores }) => ({
    name, average: Math.round(mean(scores)), belowCount: scores.filter((s) => s < WEAK_BELOW).length, attempted: scores.length,
  }));
  topics.sort((a, b) => a.average - b.average || a.name.localeCompare(b.name));

  const averages = members.map((m) => m.performance?.average).filter((v): v is number => typeof v === 'number');
  // One or two students do not speak for the class, and with a single topic there is nothing to compare.
  const known = topics.filter((t) => t.attempted >= MIN_FOR_STATS);
  const compared = known.length > 1 ? known : [];
  const headline = (t: TopicRow | undefined): TopicHeadline | null => (t ? { name: t.name, average: t.average, belowCount: t.belowCount } : null);

  const students: StudentRow[] = members.map((m) => {
    const perf = m.performance;
    const lastActiveDays = perf?.lastActiveAt ? Math.max(0, Math.floor((now.getTime() - perf.lastActiveAt.getTime()) / DAY_MS)) : null;
    const weakest = [...m.topics].sort((a, b) => a.correct / a.total - b.correct / b.total || a.name.localeCompare(b.name))[0];
    let status: StudentRow['status'] = 'on_track';
    let reason: string | null = null;
    if (lastActiveDays !== null && lastActiveDays >= INACTIVE_DAYS) {
      status = 'inactive';
      reason = `No quiz for ${lastActiveDays} days`;
    } else if (lastActiveDays === null && now.getTime() - m.joinedAt.getTime() >= INACTIVE_DAYS * DAY_MS) {
      status = 'inactive';
      reason = 'Has not taken a quiz yet';
    } else if (lastActiveDays === null) {
      status = 'new';
    } else if (perf?.average != null && perf.average < ATTENTION_BELOW) {
      status = 'attention';
      reason = `Average below ${ATTENTION_BELOW}%`;
    }
    return { id: m.id, name: m.name, average: perf?.average ?? null, weakestTopic: weakest && weakest.correct < weakest.total ? weakest.name : null, trend: perf?.trend ?? 'flat', lastActiveDays, status, reason };
  });
  students.sort((a, b) => a.name.localeCompare(b.name));

  return {
    summary: {
      studentCount: members.length,
      minForStats: MIN_FOR_STATS,
      classAverage: enough && averages.length > 0 ? Math.round(mean(averages)) : null,
      weakTopic: headline(compared[0]),
      strongTopic: headline(compared.at(-1)),
    },
    // Below the minimum, per-topic numbers could identify one student, so they are withheld.
    topics: enough ? topics : [],
    students,
  };
}
