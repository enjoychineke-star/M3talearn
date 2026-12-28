import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AuthApi } from '../auth/index.js';
import type { NotesApi } from '../notes/index.js';
import {
  answerBody,
  askQuestionBody,
  challengeBody,
  commentBody,
  CommunityService,
  respondChallengeBody,
  shareDeckBody,
  shareNoteBody,
  type AnswerView,
  type ChallengeView,
  type CommentView,
  type FollowItem,
  type LeaderboardEntry,
  type QuestionView,
  type SharedDeckView,
  type SharedNoteView,
} from './service.js';

export type {
  FollowItem,
  SharedNoteView,
  SharedDeckView,
  QuestionView,
  AnswerView,
  CommentView,
  ChallengeView,
  LeaderboardEntry,
};

export {
  shareNoteBody,
  shareDeckBody,
  askQuestionBody,
  answerBody,
  commentBody,
  challengeBody,
  respondChallengeBody,
};

/**
 * Community API for inter-module communication.
 */
export interface CommunityApi {
  listSharedNotes(subject?: string): Promise<SharedNoteView[]>;
  listSharedDecks(subject?: string): Promise<SharedDeckView[]>;
  getLeaderboard(): Promise<LeaderboardEntry[]>;
}

export interface CommunityModule {
  readonly api: CommunityApi;
  registerRoutes(app: FastifyInstance): void;
}

const idParams = z.object({ id: z.string().min(1).max(64) });
const userParams = z.object({ userId: z.string().min(1).max(64) });
const acceptParams = z.object({
  id: z.string().min(1).max(64),
  answerId: z.string().min(1).max(64),
});
const subjectQuery = z.object({ subject: z.string().min(1).max(60).optional() });
const commentQuery = z.object({
  targetType: z.enum(['note', 'deck', 'question']),
  targetId: z.string().min(1).max(64),
});

export function createCommunity(deps: {
  db: Db;
  limiter: RateLimiter;
  guard: Guard;
  auth: AuthApi;
  notes?: NotesApi;
}): CommunityModule {
  const service = new CommunityService({
    db: deps.db,
    limiter: deps.limiter,
    auth: deps.auth,
    notes: deps.notes,
  });

  return {
    api: {
      listSharedNotes: (subject) => service.listSharedNotes(subject),
      listSharedDecks: (subject) => service.listSharedDecks(subject),
      getLeaderboard: () => service.getLeaderboard(),
    },
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };
      const user = (request: Parameters<typeof principalOf>[0]): string => principalOf(request).userId;
      const id = (request: { params: unknown }): string => parse(idParams, request.params).id;

      // 1. Follow friends
      app.post('/api/community/follow/:userId', student, async (request) => {
        const targetUserId = parse(userParams, request.params).userId;
        return service.follow(user(request), targetUserId);
      });
      app.delete('/api/community/follow/:userId', student, async (request) => {
        const targetUserId = parse(userParams, request.params).userId;
        return service.unfollow(user(request), targetUserId);
      });
      app.get('/api/community/following', student, async (request) => ({
        following: await service.listFollowing(user(request)),
      }));
      app.get('/api/community/followers', student, async (request) => ({
        followers: await service.listFollowers(user(request)),
      }));

      // 2. Share notes
      app.post('/api/community/notes/share', student, async (request, reply) => {
        const body = parse(shareNoteBody, request.body);
        return reply.code(201).send(await service.shareNote(user(request), body));
      });
      app.get('/api/community/notes', student, async (request) => {
        const q = parse(subjectQuery, request.query);
        return { notes: await service.listSharedNotes(q.subject) };
      });
      app.post('/api/community/notes/:id/like', student, async (request) => {
        return service.likeSharedNote(id(request));
      });
      app.post('/api/community/notes/:id/clone', student, async (request) => {
        return service.cloneSharedNote(user(request), id(request));
      });

      // 3. Share flashcards
      app.post('/api/community/decks/share', student, async (request, reply) => {
        const body = parse(shareDeckBody, request.body);
        return reply.code(201).send(await service.shareDeck(user(request), body));
      });
      app.get('/api/community/decks', student, async (request) => {
        const q = parse(subjectQuery, request.query);
        return { decks: await service.listSharedDecks(q.subject) };
      });
      app.post('/api/community/decks/:id/like', student, async (request) => {
        return service.likeSharedDeck(id(request));
      });
      app.post('/api/community/decks/:id/clone', student, async (request) => {
        return service.cloneSharedDeck(user(request), id(request));
      });

      // 4. Compete (challenges & leaderboard)
      app.post('/api/community/challenges', student, async (request, reply) => {
        const body = parse(challengeBody, request.body);
        return reply.code(201).send(await service.createChallenge(user(request), body));
      });
      app.post('/api/community/challenges/:id/respond', student, async (request) => {
        const body = parse(respondChallengeBody, request.body);
        return service.respondToChallenge(user(request), id(request), body);
      });
      app.get('/api/community/challenges', student, async (request) => ({
        challenges: await service.listChallenges(user(request)),
      }));
      app.get('/api/community/leaderboard', student, async () => ({
        leaderboard: await service.getLeaderboard(),
      }));

      // 5. Comments & Discussions
      app.post('/api/community/comments', student, async (request, reply) => {
        const body = parse(commentBody, request.body);
        return reply.code(201).send(await service.addComment(user(request), body));
      });
      app.get('/api/community/comments', student, async (request) => {
        const q = parse(commentQuery, request.query);
        return { comments: await service.listComments(q.targetType, q.targetId) };
      });

      // 6. Community Q&A Forum
      app.post('/api/community/questions', student, async (request, reply) => {
        const body = parse(askQuestionBody, request.body);
        return reply.code(201).send(await service.askQuestion(user(request), body));
      });
      app.get('/api/community/questions', student, async (request) => {
        const q = parse(subjectQuery, request.query);
        return { questions: await service.listQuestions(q.subject) };
      });
      app.get('/api/community/questions/:id', student, async (request) => {
        return service.getQuestion(id(request));
      });
      app.post('/api/community/questions/:id/answers', student, async (request, reply) => {
        const body = parse(answerBody, request.body);
        return reply.code(201).send(await service.answerQuestion(user(request), id(request), body));
      });
      app.post('/api/community/questions/:id/upvote', student, async (request) => {
        return service.upvoteQuestion(id(request));
      });
      app.post('/api/community/answers/:id/upvote', student, async (request) => {
        return service.upvoteAnswer(id(request));
      });
      app.post('/api/community/questions/:id/accept/:answerId', student, async (request) => {
        const p = parse(acceptParams, request.params);
        return service.acceptAnswer(user(request), p.id, p.answerId);
      });
    },
  };
}
