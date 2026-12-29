import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { forbidden, rateLimited } from '../../platform/errors.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { Level } from '../../platform/levels.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import { TRACKS, type CurriculumApi, type Track } from '../curriculum/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import { COURSES, INTERESTS, type InterestId } from './data.js';
import { courseFits, streamFits, type Interests } from './engine.js';

/**
 * Guidance module ("My path"): helps a JSS 3 student choose between Science, Arts and Commercial, and a senior student
 * choose university courses and the JAMB subjects for them. It is rule-based: quiz results and what the student says
 * they enjoy, with the reasons shown. The student decides; nothing is chosen for them.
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

interface Profile { interests: Interests; track: Track | null; courses: string[] }
const isSenior = (level: Level | null): boolean => level?.startsWith('ss') ?? false;

export function createGuidance(deps: { db: Db; limiter: RateLimiter; guard: Guard; quizzes: Pick<QuizzesApi, 'performance'>; curriculum: Pick<CurriculumApi, 'subjects'> }): GuidanceModule {
  const { db } = deps;
  const profileOf = async (userId: string): Promise<Profile> => (await db.first<Profile>('SELECT interests, track, courses FROM guidance_profiles WHERE user_id = $1', [userId])) ?? { interests: {}, track: null, courses: [] };
  const taking = (track: Track): string[] => deps.curriculum.subjects().filter((s) => s.tracks.includes(track)).map((s) => s.name);

  async function view(userId: string, level: Level | null) {
    const [profile, performance] = await Promise.all([profileOf(userId), deps.quizzes.performance([userId])]);
    const scores = performance.get(userId)?.subjects ?? {};
    const taken = isSenior(level) && profile.track ? new Set(taking(profile.track)) : null;
    return {
      stage: level === null ? null : isSenior(level) ? 'senior' : 'junior',
      interests: INTERESTS.map(({ id, text }) => ({ id, text, answer: profile.interests[id] ?? null })),
      track: profile.track,
      chosen: profile.courses,
      quizzed: Object.keys(scores).length,
      streams: streamFits(profile.interests, scores).map((s) => ({ ...s, subjects: taking(s.id) })),
      courses: isSenior(level) ? courseFits(profile.interests, scores, taken) : [],
    };
  }

  const save = async (userId: string, column: 'interests' | 'track' | 'courses', value: unknown): Promise<void> => {
    const gate = await deps.limiter.hit(`guidance:${userId}`, 60, 60);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    await db.query(`INSERT INTO guidance_profiles (user_id, ${column}) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET ${column} = EXCLUDED.${column}, updated_at = now()`, [userId, value]);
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
        await save(who.userId, 'interests', JSON.stringify(parse(interestsBody, request.body).interests));
        return view(who.userId, who.level);
      });
      app.put('/api/guidance/track', student, async (request) => {
        const who = principalOf(request);
        const { track } = parse(trackBody, request.body);
        if (!isSenior(who.level) && who.level !== 'jss3') throw forbidden('You choose a stream at the end of JSS 3.');
        await save(who.userId, 'track', track);
        return view(who.userId, who.level);
      });
      app.put('/api/guidance/courses', student, async (request) => {
        const who = principalOf(request);
        if (!isSenior(who.level)) throw forbidden('Courses open in senior secondary.');
        await save(who.userId, 'courses', [...new Set(parse(coursesBody, request.body).courses)]);
        return view(who.userId, who.level);
      });
    },
  };
}
