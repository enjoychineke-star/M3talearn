import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import { MAX_NOTES, NotesService, noteBody, type NoteView } from './service.js';

export type { NoteView, NoteSummary } from './service.js';
export { MAX_BODY, MAX_NOTES } from './service.js';

/**
 * Notes module: a student's own text notes. They are the sources that flashcards are made from, the way a notebook
 * holds the material an assistant works on. It owns only the notes; other modules read them through NotesApi.
 */
export interface NotesApi {
  /** One of this student's notes (404 if it does not exist or belongs to someone else). */
  get(userId: string, id: string): Promise<NoteView>;
  /** Titles of this student's notes among the given ids. */
  titles(userId: string, ids: readonly string[]): Promise<Map<string, string>>;
  /** Adds a note to this student's own. */
  create(userId: string, note: NewNote): Promise<NoteView>;
}

export interface NewNote {
  readonly title: string;
  readonly body: string;
}

export interface NotesModule {
  readonly api: NotesApi;
  registerRoutes(app: FastifyInstance): void;
}

const idParams = z.object({ id: z.string().min(1).max(64) });

export function createNotes(deps: { db: Db; limiter: RateLimiter; guard: Guard; now?: () => Date }): NotesModule {
  const service = new NotesService(deps.db, deps.limiter, deps.now ?? (() => new Date()));
  return {
    api: { get: (userId, id) => service.get(userId, id), titles: (userId, ids) => service.titles(userId, ids), create: (userId, note) => service.create(userId, note) },
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };
      app.get('/api/notes', student, async (request) => ({ notes: await service.list(principalOf(request).userId), limit: MAX_NOTES }));
      app.post('/api/notes', student, async (request, reply) => reply.code(201).send(await service.create(principalOf(request).userId, parse(noteBody, request.body))));
      app.get('/api/notes/:id', student, async (request) => service.get(principalOf(request).userId, parse(idParams, request.params).id));
      app.put('/api/notes/:id', student, async (request) => service.update(principalOf(request).userId, parse(idParams, request.params).id, parse(noteBody, request.body)));
      app.delete('/api/notes/:id', student, async (request) => {
        await service.remove(principalOf(request).userId, parse(idParams, request.params).id);
        return { ok: true };
      });
    },
  };
}
