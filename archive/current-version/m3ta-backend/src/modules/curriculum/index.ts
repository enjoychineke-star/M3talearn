import type { FastifyInstance } from 'fastify';
import type { Db } from '../../platform/db.js';
import { parse, type Guard } from '../../platform/http.js';
import { CurriculumService, listQuery, type CurriculumView } from './service.js';

export type { CurriculumView } from './service.js';
export type { Level } from './data.js';

/**
 * Curriculum module: the subjects and topics taught at each school level (JSS 1 to SS 3). Reference data that other
 * modules (quizzes, planner, tutor, AI features) can point at by topic id.
 */
export interface CurriculumApi {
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
    api: { list: (query = {}) => service.list(query) },
    sync: () => service.sync(),
    registerRoutes(app) {
      // Anyone signed in may read it: it is the same for everyone and holds nothing personal.
      app.get('/api/curriculum', { preHandler: deps.guard() }, async (request) => service.list(parse(listQuery, request.query)));

      // Canonical REST /api/subjects
      app.get('/api/subjects', { preHandler: deps.guard() }, async (request) => {
        const data = await service.list(parse(listQuery, request.query));
        return { subjects: data.subjects };
      });

      // Canonical REST /api/topics
      app.get('/api/topics', { preHandler: deps.guard() }, async (request) => {
        const data = await service.list(parse(listQuery, request.query));
        const allTopics = data.subjects.flatMap((s) =>
          s.levels.flatMap((l) =>
            l.topics.map((t) => ({
              id: t.id,
              name: t.name,
              subjectId: s.id,
              subjectName: s.name,
              level: l.level,
              levelName: l.name,
            }))
          )
        );
        return { topics: allTopics, total: allTopics.length };
      });
    },
  };
}
