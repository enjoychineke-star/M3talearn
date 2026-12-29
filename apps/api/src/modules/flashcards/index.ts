import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AnthropicClient } from '../../platform/ai/anthropic.js';
import type { CircuitBreaker } from '../../platform/ai/breaker.js';
import type { FlashcardsConfig, TutorConfig } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { WorkerRegistry } from '../../platform/jobs.js';
import type { Logger } from '../../platform/logger.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { CurriculumApi } from '../curriculum/index.js';
import type { GuidanceApi } from '../guidance/index.js';
import type { NotesApi } from '../notes/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import { cardBody, deckBody, FlashcardsService, generateBody, reviewBody, studyQuery } from './service.js';
import { AnthropicCardWriter, ExtractiveCardWriter, type CardWriter } from './writer.js';

export type { CardRequest, CardResult, CardWriter } from './writer.js';

/**
 * Flashcards module: decks of cards made from a student's own notes (every card quotes the note, and the quote is
 * checked by code), from a syllabus topic, from questions they got wrong, or written by hand, studied with spaced repetition. It owns only its decks, cards and answers; notes
 * are read through the notes module's interface. Without an AI provider a basic writer builds cards from the note's
 * own sentences, so the feature always works.
 */
export interface PlainDeck {
  readonly title: string;
  readonly cards: ReadonlyArray<{ readonly front: string; readonly back: string }>;
}

export interface FlashcardsApi {
  /** One of this student's decks, without their study history (404 for anyone else's). */
  read(userId: string, deckId: string): Promise<PlainDeck>;
  /** Adds a new deck with these cards to this student's own. */
  add(userId: string, deck: PlainDeck): Promise<{ id: string }>;
}

export interface FlashcardsModule {
  readonly api: FlashcardsApi;
  registerRoutes(app: FastifyInstance): void;
  registerWorker(registry: WorkerRegistry): void;
}

const idParams = z.object({ id: z.string().min(1).max(64) });

export function writerFor(provider: TutorConfig): CardWriter {
  if (provider.provider === 'anthropic' && provider.apiKey) return new AnthropicCardWriter(new AnthropicClient({ apiKey: provider.apiKey, baseUrl: provider.baseUrl, model: provider.model }));
  return new ExtractiveCardWriter();
}

export function createFlashcards(deps: {
  db: Db;
  limiter: RateLimiter;
  guard: Guard;
  notes: NotesApi;
  quizzes: Pick<QuizzesApi, 'history' | 'recentMistakes' | 'workedExamples'>;
  curriculum: Pick<CurriculumApi, 'notes'>;
  guidance: GuidanceApi;
  config: FlashcardsConfig;
  provider: TutorConfig;
  log: Logger;
  writer?: CardWriter;
  breaker?: CircuitBreaker;
  now?: () => Date;
}): FlashcardsModule {
  const service = new FlashcardsService({
    db: deps.db,
    limiter: deps.limiter,
    writer: deps.writer ?? writerFor(deps.provider),
    notes: deps.notes,
    quizzes: deps.quizzes,
    curriculum: deps.curriculum,
    guidance: deps.guidance,
    config: deps.config,
    provider: deps.provider,
    log: deps.log,
    now: deps.now ?? (() => new Date()),
    ...(deps.breaker ? { breaker: deps.breaker } : {}),
  });
  return {
    api: { read: (userId, id) => service.read(userId, id), add: (userId, deck) => service.add(userId, deck) },
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };
      const user = (request: Parameters<typeof principalOf>[0]): string => principalOf(request).userId;
      const id = (request: { params: unknown }): string => parse(idParams, request.params).id;

      app.get('/api/flashcards/suggestions', student, async (request) => service.suggestions(user(request), principalOf(request).level));
      app.get('/api/flashcards/decks', student, async (request) => service.decks(user(request)));
      app.post('/api/flashcards/decks', student, async (request, reply) => reply.code(201).send(await service.createDeck(user(request), parse(deckBody, request.body).title)));
      app.get('/api/flashcards/decks/:id', student, async (request) => service.deck(user(request), id(request)));
      app.put('/api/flashcards/decks/:id', student, async (request) => service.renameDeck(user(request), id(request), parse(deckBody, request.body).title));
      app.delete('/api/flashcards/decks/:id', student, async (request) => {
        await service.deleteDeck(user(request), id(request));
        return { ok: true };
      });
      app.post('/api/flashcards/decks/:id/cards', student, async (request, reply) => reply.code(201).send(await service.addCard(user(request), id(request), parse(cardBody, request.body))));
      app.put('/api/flashcards/cards/:id', student, async (request) => service.editCard(user(request), id(request), parse(cardBody, request.body)));
      app.delete('/api/flashcards/cards/:id', student, async (request) => {
        await service.deleteCard(user(request), id(request));
        return { ok: true };
      });
      app.post('/api/flashcards/generate', student, async (request, reply) => {
        const body = parse(generateBody, request.body);
        // A request nobody is waiting for any more stops spending.
        const stop = new AbortController();
        reply.raw.on('close', () => {
          if (!reply.raw.writableFinished) stop.abort();
        });
        return service.generate(user(request), body, stop.signal);
      });
      app.get('/api/flashcards/decks/:id/study', student, async (request) => service.study(user(request), id(request), parse(studyQuery, request.query).limit));
      app.post('/api/flashcards/cards/:id/review', student, async (request) => service.review(user(request), id(request), parse(reviewBody, request.body).rating));
    },
    registerWorker(registry) {
      registry.every('flashcards.purge', 24 * 60 * 60_000, () => service.purge());
    },
  };
}
