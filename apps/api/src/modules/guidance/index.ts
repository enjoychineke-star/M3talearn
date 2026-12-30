import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { forbidden, rateLimited } from '../../platform/errors.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { Level } from '../../platform/levels.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import { TRACKS, type CurriculumApi, type Track } from '../curriculum/index.js';
import type { ExamsApi } from '../exams/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import { advise, AIM, covers, foundation, streamsFor } from './advice.js';
import { COURSES, INTERESTS, type InterestId } from './data.js';
import { courseFits, streamFits, type Interests } from './engine.js';
import { examYear } from './exam-year.js';

/**
 * Guidance module ("My path"): helps a JSS 3 student choose between Science, Arts and Commercial, and a senior student
 * choose university courses and the JAMB subjects for them. In SS 3 it also shows how ready they are for WAEC and JAMB.
 * It is rule-based: marks, what the student says they enjoy and their dream, with the reasons shown. The student decides; nothing is chosen for them.
 */
export interface GuidanceApi {
  /** The names of the subjects a senior student's stream takes. Null when every subject applies. */
  subjectsFor(userId: string, level: Level | null): Promise<ReadonlySet<string> | null>;
}

export interface GuidanceModule {
  readonly api: GuidanceApi;
  registerRoutes(app: FastifyInstance): void;
}

const interestIds = INTERESTS.map((i) => i.id) as [InterestId, ...InterestId[]];
const interestsBody = z.object({ interests: z.record(z.enum(interestIds), z.number().int().min(0).max(2)) });
const trackBody = z.object({ track: z.enum(TRACKS as unknown as [Track, ...Track[]]).nullable() });
const coursesBody = z.object({ courses: z.array(z.string().refine((id) => COURSES.some((c) => c.id === id), 'Choose a course from the list.')).max(3, 'Keep it to three courses.') });

const dreamBody = z.object({ dream: z.string().refine((id) => COURSES.some((c) => c.id === id), 'Choose a dream from the list.').nullable(), goal: z.string().trim().max(200, 'Keep it to 200 letters.') });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.').refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'Enter a real date.').nullable();
const goalsBody = z.object({ waecOn: day, jambOn: day, jambTarget: z.number().int().min(100, 'Aim for at least 100.').max(400, 'JAMB is marked out of 400.').nullable() });

interface Profile { interests: Interests; track: Track | null; courses: string[]; dream: string | null; goal: string; waec_on: string | null; jamb_on: string | null; jamb_target: number | null }
const EMPTY: Profile = { interests: {}, track: null, courses: [], dream: null, goal: '', waec_on: null, jamb_on: null, jamb_target: null };
const isSenior = (level: Level | null): boolean => level?.startsWith('ss') ?? false;

export function createGuidance(deps: { db: Db; limiter: RateLimiter; guard: Guard; quizzes: Pick<QuizzesApi, 'performance'>; curriculum: Pick<CurriculumApi, 'subjects'>; exams: ExamsApi; now?: () => Date }): GuidanceModule {
  const { db } = deps;
  const profileOf = async (userId: string): Promise<Profile> => (await db.first<Profile>("SELECT interests, track, courses, dream, goal, to_char(waec_on, 'YYYY-MM-DD') AS waec_on, to_char(jamb_on, 'YYYY-MM-DD') AS jamb_on, jamb_target FROM guidance_profiles WHERE user_id = $1", [userId])) ?? EMPTY;
  const taking = (track: Track): string[] => deps.curriculum.subjects().filter((s) => s.tracks.includes(track)).map((s) => s.name);

  async function view(userId: string, level: Level | null) {
    const junior = level !== null && !isSenior(level);
    const [profile, performance, record] = await Promise.all([profileOf(userId), deps.quizzes.performance([userId]), junior ? deps.exams.record(userId) : null]);
    const scores = performance.get(userId)?.subjects ?? {};
    const test = record?.path?.scores ?? null;
    const dream = COURSES.find((c) => c.id === profile.dream) ?? null;
    const taken = isSenior(level) && profile.track ? new Set(taking(profile.track)) : null;
    return {
      stage: level === null ? null : isSenior(level) ? 'senior' : 'junior',
      interests: INTERESTS.map(({ id, text }) => ({ id, text, answer: profile.interests[id] ?? null })),
      track: profile.track,
      // A dream from junior school starts the list.
      chosen: profile.courses.length === 0 && dream && isSenior(level) ? [dream.id] : profile.courses,
      quizzed: Object.keys(scores).length,
      streams: streamFits(profile.interests, scores, junior ? { test, dream, dreamFit: (t) => (dream ? covers(dream, taking(t)) : 0) } : undefined).map((s) => ({ ...s, subjects: taking(s.id) })),
      courses: isSenior(level) ? courseFits(profile.interests, scores, taken) : [],
      finder: junior ? {
        dreams: COURSES.map(({ id, name, field, work }) => ({ id, name, field, work })),
        dream: dream ? { id: dream.id, name: dream.name, work: dream.work, streams: streamsFor(dream, taking), foundation: foundation(dream, scores) } : null,
        goal: profile.goal,
        aim: AIM,
        test: record?.path ?? null,
        advice: advise({ dream, scores, test, taking, testOpen: level === 'jss3' }),
      } : null,
    };
  }

  async function year(userId: string) {
    const [profile, performance, record] = await Promise.all([profileOf(userId), deps.quizzes.performance([userId]), deps.exams.record(userId)]);
    const subjects = profile.track ? taking(profile.track) : deps.curriculum.subjects().filter((s) => s.jamb || record.waec[s.name]).map((s) => s.name);
    const wanted = profile.courses.length > 0 ? profile.courses : profile.dream ? [profile.dream] : [];
    return {
      today: (deps.now?.() ?? new Date()).toISOString().slice(0, 10),
      track: profile.track,
      goals: { waecOn: profile.waec_on, jambOn: profile.jamb_on, jambTarget: profile.jamb_target },
      ...examYear({ subjects, record, scores: performance.get(userId)?.subjects ?? {}, courses: COURSES.filter((c) => wanted.includes(c.id)) }),
    };
  }

  const save = async (userId: string, values: Readonly<Partial<Record<'interests' | 'track' | 'courses' | 'dream' | 'goal' | 'waec_on' | 'jamb_on' | 'jamb_target', unknown>>>): Promise<void> => {
    const gate = await deps.limiter.hit(`guidance:${userId}`, 60, 60);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    // The names are the ones listed in the type above, never a student's words.
    const columns = Object.keys(values);
    await db.query(
      `INSERT INTO guidance_profiles (user_id, ${columns.join(', ')}) VALUES ($1, ${columns.map((_, i) => `$${i + 2}`).join(', ')}) ON CONFLICT (user_id) DO UPDATE SET ${columns.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}, updated_at = now()`,
      [userId, ...Object.values(values)],
    );
  };

  return {
    api: {
      async subjectsFor(userId, level) {
        if (!isSenior(level)) return null;
        const { track } = await profileOf(userId);
        return track ? new Set(taking(track)) : null;
      },
    },
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };
      app.get('/api/guidance', student, async (request) => view(principalOf(request).userId, principalOf(request).level));
      app.put('/api/guidance/interests', student, async (request) => {
        const who = principalOf(request);
        await save(who.userId, { interests: JSON.stringify(parse(interestsBody, request.body).interests) });
        return view(who.userId, who.level);
      });
      app.put('/api/guidance/track', student, async (request) => {
        const who = principalOf(request);
        const { track } = parse(trackBody, request.body);
        if (!isSenior(who.level) && who.level !== 'jss3') throw forbidden('You choose a stream at the end of JSS 3.');
        await save(who.userId, { track });
        return view(who.userId, who.level);
      });
      app.put('/api/guidance/dream', student, async (request) => {
        const who = principalOf(request);
        if (!who.level || isSenior(who.level)) throw forbidden('Senior students choose courses instead.');
        await save(who.userId, parse(dreamBody, request.body));
        return view(who.userId, who.level);
      });
      app.get('/api/guidance/exam-year', student, async (request) => {
        const who = principalOf(request);
        if (who.level !== 'ss3') throw forbidden('This page opens in SS 3.');
        return year(who.userId);
      });
      app.put('/api/guidance/exam-year', student, async (request) => {
        const who = principalOf(request);
        if (who.level !== 'ss3') throw forbidden('This page opens in SS 3.');
        const { waecOn, jambOn, jambTarget } = parse(goalsBody, request.body);
        await save(who.userId, { waec_on: waecOn, jamb_on: jambOn, jamb_target: jambTarget });
        return year(who.userId);
      });
      app.put('/api/guidance/courses', student, async (request) => {
        const who = principalOf(request);
        if (!isSenior(who.level)) throw forbidden('Courses open in senior secondary.');
        await save(who.userId, { courses: [...new Set(parse(coursesBody, request.body).courses)] });
        return view(who.userId, who.level);
      });
    },
  };
}
