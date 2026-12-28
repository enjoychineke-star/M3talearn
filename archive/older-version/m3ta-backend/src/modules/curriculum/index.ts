import type { FastifyInstance } from 'fastify';
import type { Db } from '../../platform/db.js';
import { parse, type Guard } from '../../platform/http.js';
import { CurriculumService, listQuery, type CurriculumView, type TopicInfo } from './service.js';

export type { CurriculumView, TopicInfo } from './service.js';
export type { Level } from './data.js';

/**
 * Curriculum module: the subjects and topics taught at each school level (JSS 1 to SS 3). Reference data that other
 * modules (quizzes, planner, tutor, AI features) can point at by topic id.
 */
export interface CurriculumApi {
  /** One topic with its subject and level, or null when there is no such topic. */
  find(topicId: string): Promise<TopicInfo | null>;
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
  return {
    api: { list: (query = {}) => service.list(query), find: (topicId) => service.find(topicId) },
    sync: () => service.sync(),
    registerRoutes(app) {
      // Anyone signed in may read it: it is the same for everyone and holds nothing personal.
      app.get('/api/curriculum', { preHandler: deps.guard() }, async (request) => service.list(parse(listQuery, request.query)));
    },
  };
}
