import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { parse, type Guard } from '../../platform/http.js';
import { notFound } from '../../platform/errors.js';
import { SUBJECTS, TOPIC_NOTES, topicSeeds, type Level, type TopicNotes, type Track } from './data.js';
import type { Match } from './search.js';
import { CurriculumService, listQuery, type CurriculumView, type TopicInfo } from './service.js';

export type { CurriculumView, TopicInfo } from './service.js';
export type { Match as TopicMatch } from './search.js';
export { TRACKS } from './data.js';
export type { Level, TopicNotes, Track } from './data.js';

export interface SubjectInfo {
  readonly id: string;
  readonly name: string;
  readonly tracks: readonly Track[];
  readonly jamb: boolean;
  /** The classes that have it. */
  readonly levels: readonly Level[];
}

/**
 * Curriculum module: the subjects and topics taught at each school level (JSS 1 to SS 3). Reference data that other
 * modules (quizzes, planner, tutor, AI features) can point at by topic id.
 */
export interface CurriculumApi {
  /** One topic with its subject and level, or null when there is no such topic. */
  find(topicId: string): Promise<TopicInfo | null>;
  /** Every subject, in the order students see them. */
  subjects(): readonly SubjectInfo[];
  /** The study notes of one topic: a summary and the key ideas. */
  notes(topicId: string): TopicNotes | null;
  /** The notes of every topic. */
  allNotes(): readonly TopicNotes[];
  /** The topics a sentence is most likely about, best first. */
  search(text: string, level?: Level | null, limit?: number): Match[];
  /** The telling words of a sentence, as the search sees them. */
  terms(text: string): string[];
  list(query?: { subject?: string; level?: 'jss1' | 'jss2' | 'jss3' | 'ss1' | 'ss2' | 'ss3' }): Promise<CurriculumView>;
}

export interface CurriculumModule {
  readonly api: CurriculumApi;
  /** Loads the catalogue into the database. Called once when the app starts. */
  sync(): Promise<void>;
  registerRoutes(app: FastifyInstance): void;
}

export function createCurriculum(deps: { db: Db; guard: Guard }): CurriculumModule {
  const service = new CurriculumService(deps.db);
  const seeds = topicSeeds();
  const subjects: readonly SubjectInfo[] = SUBJECTS.map(({ id, name, tracks, jamb }) => ({ id, name, tracks, jamb, levels: [...new Set(seeds.filter((t) => t.subject === id).map((t) => t.level))] }));
  return {
    api: {
      list: (query = {}) => service.list(query),
      find: (topicId) => service.find(topicId),
      subjects: () => subjects,
      notes: (topicId) => service.notes(topicId),
      allNotes: () => [...TOPIC_NOTES.values()],
      search: (text, level = null, limit) => service.search(text, level, limit),
      terms: (text) => service.terms(text),
    },
    sync: () => service.sync(),
    registerRoutes(app) {
      // Anyone signed in may read it: it is the same for everyone and holds nothing personal.
      app.get('/api/curriculum', { preHandler: deps.guard() }, async (request) => service.list(parse(listQuery, request.query)));
      app.get('/api/curriculum/topics/:topicId', { preHandler: deps.guard() }, async (request) => {
        const { topicId } = parse(z.object({ topicId: z.string().max(100) }), request.params);
        const notes = service.notes(topicId);
        if (!notes) throw notFound('That topic does not exist.');
        return notes;
      });
    },
  };
}
