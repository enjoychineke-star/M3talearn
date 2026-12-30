import type { Track } from '../curriculum/index.js';
import type { PathScores } from '../exams/index.js';
import { COURSES, INTERESTS, STREAMS, type Course, type InterestId } from './data.js';

export type Interests = Readonly<Partial<Record<InterestId, number>>>;
export type Scores = Readonly<Record<string, number>>;

export interface Fit {
  /** 0 to 100, or null when nothing is known yet. */
  readonly fit: number | null;
  /** Plain sentences on where the number comes from. */
  readonly because: readonly string[];
}

const average = (values: readonly number[]): number | null => (values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length);
const list = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** Quiz results count for a little more than interests. The half that is not known yet counts as middling, so neither can look certain alone. */
function blend(score: number | null, interest: number | null): number | null {
  return score === null && interest === null ? null : Math.round((score ?? 50) * 0.6 + (interest ?? 50) * 0.4);
}

/** Counts what is not known yet as middling, so one good result does not make a course look certain. */
const guarded = (values: ReadonlyArray<number | undefined>): number | null => (values.every((v) => v === undefined) ? null : average(values.map((v) => v ?? 50)));

const liking = (interests: Interests, ids: readonly InterestId[]): number | null => {
  const given = ids.flatMap((id) => interests[id] ?? []);
  return given.length === 0 ? null : ((average(given) ?? 0) / 2) * 100;
};

const enjoyed = (interests: Interests, ids: readonly InterestId[]): string[] => INTERESTS.filter((i) => ids.includes(i.id) && interests[i.id] === 2).map((i) => i.text);

function scoreReasons(scores: Scores, subjects: readonly string[]): string[] {
  const known = subjects.filter((s) => scores[s] !== undefined).sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0));
  const strong = known.filter((s) => (scores[s] ?? 0) >= 70);
  const weak = known.filter((s) => (scores[s] ?? 0) < 50);
  return [
    ...(strong.length > 0 ? [`You are doing well in ${list(strong.slice(0, 3))}.`] : []),
    ...(weak.length > 0 ? [`${list(weak.slice(0, 3))} ${weak.length === 1 ? 'needs' : 'need'} more work first.`] : []),
  ];
}

/** What JSS students can add to their marks and likes. `dreamFit` says how much of what the dream needs a stream teaches, 0 to 1. */
export interface Extra { readonly test: PathScores | null; readonly dream: Course | null; readonly dreamFit: (track: Track) => number }

export function streamFits(interests: Interests, scores: Scores, extra?: Extra): Array<Fit & { id: Track; name: string; about: string; careers: readonly string[] }> {
  return STREAMS.map(({ id, name, about, careers, signs }) => {
    const ids = INTERESTS.filter((i) => (i.tracks as readonly Track[]).includes(id)).map((i) => i.id);
    const test = extra?.test?.[id];
    const marks = average([average(signs.flatMap((s) => scores[s] ?? [])), test ?? null].filter((v) => v !== null));
    const liked = liking(interests, ids);
    // A dream counts for a fifth. The rest is marks and likes, weighed as before.
    const fit = extra?.dream ? Math.round((blend(marks, liked) ?? 50) * 0.8 + extra.dreamFit(id) * 20) : blend(marks, liked);
    const own = [
      ...(extra?.dream && extra.dreamFit(id) === 1 ? [`It leads to your dream: ${extra.dream.name}.`] : []),
      ...(test === undefined ? [] : [`You scored ${test}% in this part of the Path Finder.`]),
    ];
    return { id, name, about, careers, fit, because: [...own, ...scoreReasons(scores, signs), ...enjoyed(interests, ids).slice(0, 2).map((t) => `You said: “${t}”`)] };
  }).sort((a, b) => (b.fit ?? -1) - (a.fit ?? -1));
}

/** The three JAMB subjects this student would do best with for a course: the fixed ones, then their strongest of the rest. */
export function bestSubjects(course: Course, scores: Scores, taken: ReadonlySet<string> | null): string[] {
  const rest = [...(course.choose?.from ?? [])].filter((s) => !course.needs.includes(s));
  const rank = (s: string): number => (taken && !taken.has(s) ? -100 : 0) + (scores[s] ?? 40);
  return [...course.needs, ...rest.sort((a, b) => rank(b) - rank(a)).slice(0, course.choose?.count ?? 0)];
}

export interface CourseFit extends Fit {
  readonly id: string;
  readonly name: string;
  readonly field: string;
  readonly work: string;
  readonly subjects: readonly string[];
  /** The rule in words, such as "Mathematics, Physics and one of ...". */
  readonly rule: string;
  /** Subjects in it that the student's stream does not usually take. */
  readonly missing: readonly string[];
  /** Subjects in it without a quiz yet: taking one makes the number surer. */
  readonly untested: readonly string[];
}

const COUNT_WORDS = ['', 'one', 'two', 'three'];
const ruleOf = (c: Course): string => {
  const pick = c.choose ? `any ${COUNT_WORDS[c.choose.count] ?? c.choose.count} of ${list(c.choose.from).replace(/ and ([^,]*)$/, ' or $1')}` : '';
  return c.needs.length === 0 ? pick.charAt(0).toUpperCase() + pick.slice(1) : c.choose ? `${c.needs.join(', ')}, and ${pick}` : list(c.needs);
};

export function courseFits(interests: Interests, scores: Scores, taken: ReadonlySet<string> | null): CourseFit[] {
  return COURSES.map((c) => {
    const subjects = bestSubjects(c, scores, taken);
    const all = ['English Language', ...subjects];
    const missing = taken ? subjects.filter((s) => !taken.has(s)) : [];
    return {
      signs: c.interests, id: c.id, name: c.name, field: c.field, work: c.work, subjects, rule: ruleOf(c), missing,
      untested: all.filter((s) => scores[s] === undefined),
      fit: blend(guarded(all.map((s) => scores[s])), guarded(c.interests.map((i) => (interests[i] === undefined ? undefined : interests[i] * 50)))),
      because: [...scoreReasons(scores, all), ...enjoyed(interests, c.interests).slice(0, 2).map((t) => `You said: “${t}”`)],
    };
  }).sort((a, b) => a.missing.length - b.missing.length || (b.fit ?? -1) - (a.fit ?? -1) || enjoyed(interests, b.signs).length - enjoyed(interests, a.signs).length).map(({ signs: _signs, ...fit }) => fit);
}
