import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { conflict, forbidden, notFound, validation } from '../../platform/errors.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AuthApi } from '../auth/index.js';
import type { NotesApi } from '../notes/index.js';

export const shareNoteBody = z.object({
  noteId: z.string().min(1).max(64).optional(),
  title: z.string().min(1).max(200).optional(),
  body: z.string().min(1).max(50000).optional(),
  subject: z.string().min(1).max(60),
});

export const shareDeckBody = z.object({
  title: z.string().min(1).max(200),
  subject: z.string().min(1).max(60),
  cards: z
    .array(
      z.object({
        front: z.string().min(1).max(1000),
        back: z.string().min(1).max(2000),
      }),
    )
    .min(1)
    .max(500),
});

export const askQuestionBody = z.object({
  subject: z.string().min(1).max(60),
  title: z.string().min(5).max(200),
  content: z.string().min(10).max(5000),
});

export const answerBody = z.object({
  content: z.string().min(1).max(5000),
  isAiTutor: z.boolean().optional(),
});

export const commentBody = z.object({
  targetType: z.enum(['note', 'deck', 'question']),
  targetId: z.string().min(1).max(64),
  content: z.string().min(1).max(1000),
});

export const challengeBody = z.object({
  challengedId: z.string().min(1).max(64),
  topicId: z.string().min(1).max(120),
  topicName: z.string().min(1).max(120),
  score: z.number().int().min(0).max(100),
});

export const respondChallengeBody = z.object({
  score: z.number().int().min(0).max(100),
});

export interface FollowItem {
  userId: string;
  userName: string;
  createdAt: string;
}

export interface SharedNoteView {
  id: string;
  userId: string;
  userName: string;
  title: string;
  body: string;
  subject: string;
  likes: number;
  clones: number;
  createdAt: string;
  updatedAt: string;
}

export interface SharedDeckView {
  id: string;
  userId: string;
  userName: string;
  title: string;
  subject: string;
  cardCount: number;
  cards: Array<{ front: string; back: string }>;
  likes: number;
  clones: number;
  createdAt: string;
  updatedAt: string;
}

export interface QuestionView {
  id: string;
  userId: string;
  userName: string;
  subject: string;
  title: string;
  content: string;
  upvotes: number;
  answersCount: number;
  resolved: boolean;
  createdAt: string;
  answers?: AnswerView[];
}

export interface AnswerView {
  id: string;
  questionId: string;
  userId: string;
  userName: string;
  content: string;
  upvotes: number;
  accepted: boolean;
  isAiTutor: boolean;
  createdAt: string;
}

export interface CommentView {
  id: string;
  userId: string;
  userName: string;
  targetType: 'note' | 'deck' | 'question';
  targetId: string;
  content: string;
  createdAt: string;
}

export interface ChallengeView {
  id: string;
  challengerId: string;
  challengerName: string;
  challengedId: string;
  challengedName: string;
  topicId: string;
  topicName: string;
  challengerScore: number;
  challengedScore: number | null;
  status: 'pending' | 'completed' | 'declined';
  winner?: 'challenger' | 'challenged' | 'tie' | null;
  createdAt: string;
  completedAt: string | null;
}

export interface LeaderboardEntry {
  userId: string;
  userName: string;
  wins: number;
  challengesPlayed: number;
  averageScore: number;
}

/**
 * Community service managing student social learning:
 * 1. Follow friends (social graph)
 * 2. Share notes (publish, like, clone)
 * 3. Share flashcards (publish, like, import)
 * 4. Compete (peer duels, leaderboards)
 * 5. Comments & Discussions (threaded conversations on materials)
 * 6. Community Q&A forum (with peer responses and AI tutor answers)
 */
export class CommunityService {
  private readonly db: Db;
  private readonly limiter: RateLimiter;
  private readonly auth: AuthApi;
  private readonly notes?: NotesApi;

  constructor(deps: { db: Db; limiter: RateLimiter; auth: AuthApi; notes?: NotesApi }) {
    this.db = deps.db;
    this.limiter = deps.limiter;
    this.auth = deps.auth;
    this.notes = deps.notes;
  }

  /** Resolves user display name via AuthApi, falling back gracefully to 'Student'. */
  private async resolveUserName(userId: string): Promise<string> {
    const names = await this.auth.userNames([userId]);
    return names.get(userId) ?? 'Student';
  }

  // --------------------------------------------------------------------------
  // 1. FOLLOW FRIENDS
  // --------------------------------------------------------------------------

  /** Follows another student. Blocks self-following. */
  async follow(followerId: string, followingId: string): Promise<{ ok: true; followingId: string }> {
    if (followerId === followingId) {
      throw validation('Students cannot follow themselves.');
    }
    await this.limiter.check(`community:follow:${followerId}`, 30, 60_000);

    await this.db.query(
      `INSERT INTO community_follows (follower_id, following_id)
       VALUES ($1, $2)
       ON CONFLICT (follower_id, following_id) DO NOTHING`,
      [followerId, followingId],
    );
    return { ok: true, followingId };
  }

  /** Unfollows a student. */
  async unfollow(followerId: string, followingId: string): Promise<{ ok: true }> {
    await this.db.query(
      `DELETE FROM community_follows
       WHERE follower_id = $1 AND following_id = $2`,
      [followerId, followingId],
    );
    return { ok: true };
  }

  /** Lists accounts followed by the student. */
  async listFollowing(followerId: string): Promise<FollowItem[]> {
    const rows = await this.db.query<{ following_id: string; created_at: string }>(
      `SELECT following_id, created_at
       FROM community_follows
       WHERE follower_id = $1
       ORDER BY created_at DESC`,
      [followerId],
    );
    const names = await this.auth.userNames(rows.map((r) => r.following_id));
    return rows.map((r) => ({
      userId: r.following_id,
      userName: names.get(r.following_id) ?? 'Student',
      createdAt: r.created_at,
    }));
  }

  /** Lists students following this user. */
  async listFollowers(followingId: string): Promise<FollowItem[]> {
    const rows = await this.db.query<{ follower_id: string; created_at: string }>(
      `SELECT follower_id, created_at
       FROM community_follows
       WHERE following_id = $1
       ORDER BY created_at DESC`,
      [followingId],
    );
    const names = await this.auth.userNames(rows.map((r) => r.follower_id));
    return rows.map((r) => ({
      userId: r.follower_id,
      userName: names.get(r.follower_id) ?? 'Student',
      createdAt: r.created_at,
    }));
  }

  // --------------------------------------------------------------------------
  // 2. SHARE NOTES
  // --------------------------------------------------------------------------

  /** Shares a note with the community. Supports referencing existing note or providing content. */
  async shareNote(
    userId: string,
    input: z.infer<typeof shareNoteBody>,
  ): Promise<SharedNoteView> {
    await this.limiter.check(`community:share_note:${userId}`, 15, 60_000);
    let title = input.title;
    let body = input.body;

    if (input.noteId && this.notes) {
      const existing = await this.notes.get(userId, input.noteId);
      title = title ?? existing.title;
      body = body ?? existing.body;
    }

    if (!title || !body) {
      throw validation('Title and body are required to share a note.');
    }

    const userName = await this.resolveUserName(userId);
    const row = await this.db.first<{
      id: string;
      user_id: string;
      user_name: string;
      title: string;
      body: string;
      subject: string;
      likes: number;
      clones: number;
      created_at: string;
      updated_at: string;
    }>(
      `INSERT INTO community_shared_notes (user_id, user_name, title, body, subject)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, user_id, user_name, title, body, subject, likes, clones, created_at, updated_at`,
      [userId, userName, title, body, input.subject],
    );
    if (!row) throw validation('Failed to share note.');

    return {
      id: row.id,
      userId: row.user_id,
      userName: row.user_name,
      title: row.title,
      body: row.body,
      subject: row.subject,
      likes: row.likes,
      clones: row.clones,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /** Lists shared study notes, optionally filtered by subject. */
  async listSharedNotes(subject?: string): Promise<SharedNoteView[]> {
    const rows = subject
      ? await this.db.query<{
          id: string;
          user_id: string;
          user_name: string;
          title: string;
          body: string;
          subject: string;
          likes: number;
          clones: number;
          created_at: string;
          updated_at: string;
        }>(
          `SELECT id, user_id, user_name, title, body, subject, likes, clones, created_at, updated_at
           FROM community_shared_notes
           WHERE subject = $1
           ORDER BY created_at DESC
           LIMIT 100`,
          [subject],
        )
      : await this.db.query<{
          id: string;
          user_id: string;
          user_name: string;
          title: string;
          body: string;
          subject: string;
          likes: number;
          clones: number;
          created_at: string;
          updated_at: string;
        }>(
          `SELECT id, user_id, user_name, title, body, subject, likes, clones, created_at, updated_at
           FROM community_shared_notes
           ORDER BY created_at DESC
           LIMIT 100`,
        );

    return rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      userName: row.user_name,
      title: row.title,
      body: row.body,
      subject: row.subject,
      likes: row.likes,
      clones: row.clones,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  /** Increments like count on a shared note. */
  async likeSharedNote(id: string): Promise<{ ok: true; likes: number }> {
    const row = await this.db.first<{ likes: number }>(
      `UPDATE community_shared_notes
       SET likes = likes + 1
       WHERE id = $1
       RETURNING likes`,
      [id],
    );
    if (!row) throw notFound('Shared note not found.');
    return { ok: true, likes: row.likes };
  }

  /** Clones a shared note into the student's notebook. */
  async cloneSharedNote(
    userId: string,
    id: string,
  ): Promise<{ ok: true; clonedNote: { title: string; body: string; subject: string } }> {
    const row = await this.db.first<{ title: string; body: string; subject: string }>(
      `UPDATE community_shared_notes
       SET clones = clones + 1
       WHERE id = $1
       RETURNING title, body, subject`,
      [id],
    );
    if (!row) throw notFound('Shared note not found.');
    return {
      ok: true,
      clonedNote: {
        title: row.title,
        body: row.body,
        subject: row.subject,
      },
    };
  }

  // --------------------------------------------------------------------------
  // 3. SHARE FLASHCARDS
  // --------------------------------------------------------------------------

  /** Shares a flashcard deck with the community. */
  async shareDeck(
    userId: string,
    input: z.infer<typeof shareDeckBody>,
  ): Promise<SharedDeckView> {
    await this.limiter.check(`community:share_deck:${userId}`, 15, 60_000);
    const userName = await this.resolveUserName(userId);

    const row = await this.db.first<{
      id: string;
      user_id: string;
      user_name: string;
      title: string;
      subject: string;
      card_count: number;
      cards: string | Array<{ front: string; back: string }>;
      likes: number;
      clones: number;
      created_at: string;
      updated_at: string;
    }>(
      `INSERT INTO community_shared_decks (user_id, user_name, title, subject, card_count, cards)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, user_id, user_name, title, subject, card_count, cards, likes, clones, created_at, updated_at`,
      [userId, userName, input.title, input.subject, input.cards.length, JSON.stringify(input.cards)],
    );
    if (!row) throw validation('Failed to share deck.');

    const parsedCards = typeof row.cards === 'string' ? JSON.parse(row.cards) : row.cards;
    return {
      id: row.id,
      userId: row.user_id,
      userName: row.user_name,
      title: row.title,
      subject: row.subject,
      cardCount: row.card_count,
      cards: parsedCards,
      likes: row.likes,
      clones: row.clones,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /** Lists shared flashcard decks. */
  async listSharedDecks(subject?: string): Promise<SharedDeckView[]> {
    const rows = subject
      ? await this.db.query<{
          id: string;
          user_id: string;
          user_name: string;
          title: string;
          subject: string;
          card_count: number;
          cards: string | Array<{ front: string; back: string }>;
          likes: number;
          clones: number;
          created_at: string;
          updated_at: string;
        }>(
          `SELECT id, user_id, user_name, title, subject, card_count, cards, likes, clones, created_at, updated_at
           FROM community_shared_decks
           WHERE subject = $1
           ORDER BY created_at DESC
           LIMIT 100`,
          [subject],
        )
      : await this.db.query<{
          id: string;
          user_id: string;
          user_name: string;
          title: string;
          subject: string;
          card_count: number;
          cards: string | Array<{ front: string; back: string }>;
          likes: number;
          clones: number;
          created_at: string;
          updated_at: string;
        }>(
          `SELECT id, user_id, user_name, title, subject, card_count, cards, likes, clones, created_at, updated_at
           FROM community_shared_decks
           ORDER BY created_at DESC
           LIMIT 100`,
        );

    return rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      userName: row.user_name,
      title: row.title,
      subject: row.subject,
      cardCount: row.card_count,
      cards: typeof row.cards === 'string' ? JSON.parse(row.cards) : row.cards,
      likes: row.likes,
      clones: row.clones,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  /** Increments like count on a shared deck. */
  async likeSharedDeck(id: string): Promise<{ ok: true; likes: number }> {
    const row = await this.db.first<{ likes: number }>(
      `UPDATE community_shared_decks
       SET likes = likes + 1
       WHERE id = $1
       RETURNING likes`,
      [id],
    );
    if (!row) throw notFound('Shared deck not found.');
    return { ok: true, likes: row.likes };
  }

  /** Clones / exports a shared deck into student's personal collection. */
  async cloneSharedDeck(
    _userId: string,
    id: string,
  ): Promise<{ ok: true; deck: { title: string; subject: string; cards: Array<{ front: string; back: string }> } }> {
    const row = await this.db.first<{
      title: string;
      subject: string;
      cards: string | Array<{ front: string; back: string }>;
    }>(
      `UPDATE community_shared_decks
       SET clones = clones + 1
       WHERE id = $1
       RETURNING title, subject, cards`,
      [id],
    );
    if (!row) throw notFound('Shared deck not found.');
    return {
      ok: true,
      deck: {
        title: row.title,
        subject: row.subject,
        cards: typeof row.cards === 'string' ? JSON.parse(row.cards) : row.cards,
      },
    };
  }

  // --------------------------------------------------------------------------
  // 4. COMPETE (PEER CHALLENGES & LEADERBOARD)
  // --------------------------------------------------------------------------

  /** Creates a study challenge duel against a peer student. */
  async createChallenge(
    challengerId: string,
    input: z.infer<typeof challengeBody>,
  ): Promise<ChallengeView> {
    if (challengerId === input.challengedId) {
      throw validation('Students cannot challenge themselves.');
    }
    await this.limiter.check(`community:challenge:${challengerId}`, 20, 60_000);

    const names = await this.auth.userNames([challengerId, input.challengedId]);
    const challengerName = names.get(challengerId) ?? 'Challenger';
    const challengedName = names.get(input.challengedId) ?? 'Opponent';

    const row = await this.db.first<{
      id: string;
      challenger_id: string;
      challenger_name: string;
      challenged_id: string;
      challenged_name: string;
      topic_id: string;
      topic_name: string;
      challenger_score: number;
      challenged_score: number | null;
      status: 'pending' | 'completed' | 'declined';
      created_at: string;
      completed_at: string | null;
    }>(
      `INSERT INTO community_challenges (challenger_id, challenger_name, challenged_id, challenged_name, topic_id, topic_name, challenger_score)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, challenger_id, challenger_name, challenged_id, challenged_name, topic_id, topic_name, challenger_score, challenged_score, status, created_at, completed_at`,
      [challengerId, challengerName, input.challengedId, challengedName, input.topicId, input.topicName, input.score],
    );
    if (!row) throw validation('Failed to create challenge.');

    return {
      id: row.id,
      challengerId: row.challenger_id,
      challengerName: row.challenger_name,
      challengedId: row.challenged_id,
      challengedName: row.challenged_name,
      topicId: row.topic_id,
      topicName: row.topic_name,
      challengerScore: row.challenger_score,
      challengedScore: row.challenged_score,
      status: row.status,
      winner: null,
      createdAt: row.created_at,
      completedAt: row.completed_at,
    };
  }

  /** Completes a study challenge by recording the opponent's score and deciding the winner. */
  async respondToChallenge(
    challengedId: string,
    challengeId: string,
    input: z.infer<typeof respondChallengeBody>,
  ): Promise<ChallengeView> {
    const existing = await this.db.first<{
      id: string;
      challenger_id: string;
      challenger_name: string;
      challenged_id: string;
      challenged_name: string;
      topic_id: string;
      topic_name: string;
      challenger_score: number;
      status: string;
      created_at: string;
    }>(
      `SELECT id, challenger_id, challenger_name, challenged_id, challenged_name, topic_id, topic_name, challenger_score, status, created_at
       FROM community_challenges
       WHERE id = $1`,
      [challengeId],
    );

    if (!existing) throw notFound('Challenge not found.');
    if (existing.challenged_id !== challengedId) throw forbidden('Only challenged peer can respond.');
    if (existing.status !== 'pending') throw conflict('Challenge has already been completed or declined.');

    const row = await this.db.first<{
      id: string;
      challenger_id: string;
      challenger_name: string;
      challenged_id: string;
      challenged_name: string;
      topic_id: string;
      topic_name: string;
      challenger_score: number;
      challenged_score: number;
      status: 'pending' | 'completed' | 'declined';
      created_at: string;
      completed_at: string;
    }>(
      `UPDATE community_challenges
       SET challenged_score = $1, status = 'completed', completed_at = now()
       WHERE id = $2
       RETURNING id, challenger_id, challenger_name, challenged_id, challenged_name, topic_id, topic_name, challenger_score, challenged_score, status, created_at, completed_at`,
      [input.score, challengeId],
    );
    if (!row) throw notFound('Challenge not found.');

    let winner: 'challenger' | 'challenged' | 'tie' = 'tie';
    if (row.challenger_score > row.challenged_score) winner = 'challenger';
    else if (row.challenged_score > row.challenger_score) winner = 'challenged';

    return {
      id: row.id,
      challengerId: row.challenger_id,
      challengerName: row.challenger_name,
      challengedId: row.challenged_id,
      challengedName: row.challenged_name,
      topicId: row.topic_id,
      topicName: row.topic_name,
      challengerScore: row.challenger_score,
      challengedScore: row.challenged_score,
      status: row.status,
      winner,
      createdAt: row.created_at,
      completedAt: row.completed_at,
    };
  }

  /** Lists challenges involving the student. */
  async listChallenges(userId: string): Promise<ChallengeView[]> {
    const rows = await this.db.query<{
      id: string;
      challenger_id: string;
      challenger_name: string;
      challenged_id: string;
      challenged_name: string;
      topic_id: string;
      topic_name: string;
      challenger_score: number;
      challenged_score: number | null;
      status: 'pending' | 'completed' | 'declined';
      created_at: string;
      completed_at: string | null;
    }>(
      `SELECT id, challenger_id, challenger_name, challenged_id, challenged_name, topic_id, topic_name, challenger_score, challenged_score, status, created_at, completed_at
       FROM community_challenges
       WHERE challenger_id = $1 OR challenged_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [userId],
    );

    return rows.map((r) => {
      let winner: 'challenger' | 'challenged' | 'tie' | null = null;
      if (r.status === 'completed' && r.challenged_score !== null) {
        if (r.challenger_score > r.challenged_score) winner = 'challenger';
        else if (r.challenged_score > r.challenger_score) winner = 'challenged';
        else winner = 'tie';
      }
      return {
        id: r.id,
        challengerId: r.challenger_id,
        challengerName: r.challenger_name,
        challengedId: r.challenged_id,
        challengedName: r.challenged_name,
        topicId: r.topic_id,
        topicName: r.topic_name,
        challengerScore: r.challenger_score,
        challengedScore: r.challenged_score,
        status: r.status,
        winner,
        createdAt: r.created_at,
        completedAt: r.completed_at,
      };
    });
  }

  /** Computes community competition leaderboard based on duel wins and scores. */
  async getLeaderboard(): Promise<LeaderboardEntry[]> {
    const challenges = await this.db.query<{
      challenger_id: string;
      challenger_name: string;
      challenger_score: number;
      challenged_id: string;
      challenged_name: string;
      challenged_score: number;
    }>(
      `SELECT challenger_id, challenger_name, challenger_score, challenged_id, challenged_name, challenged_score
       FROM community_challenges
       WHERE status = 'completed' AND challenged_score IS NOT NULL`,
    );

    const stats = new Map<string, { name: string; wins: number; totalScore: number; games: number }>();

    for (const c of challenges) {
      const getOrCreate = (id: string, name: string) => {
        let entry = stats.get(id);
        if (!entry) {
          entry = { name, wins: 0, totalScore: 0, games: 0 };
          stats.set(id, entry);
        }
        return entry;
      };

      const challenger = getOrCreate(c.challenger_id, c.challenger_name);
      const challenged = getOrCreate(c.challenged_id, c.challenged_name);

      challenger.games++;
      challenger.totalScore += c.challenger_score;
      challenged.games++;
      challenged.totalScore += c.challenged_score;

      if (c.challenger_score > c.challenged_score) challenger.wins++;
      else if (c.challenged_score > c.challenger_score) challenged.wins++;
    }

    const leaderboard: LeaderboardEntry[] = [];
    for (const [userId, s] of stats.entries()) {
      leaderboard.push({
        userId,
        userName: s.name,
        wins: s.wins,
        challengesPlayed: s.games,
        averageScore: s.games > 0 ? Math.round(s.totalScore / s.games) : 0,
      });
    }

    return leaderboard.sort((a, b) => b.wins - a.wins || b.averageScore - a.averageScore).slice(0, 50);
  }

  // --------------------------------------------------------------------------
  // 5. COMMENTS & DISCUSSIONS
  // --------------------------------------------------------------------------

  /** Adds a contextual discussion comment on a note, deck, or question. */
  async addComment(
    userId: string,
    input: z.infer<typeof commentBody>,
  ): Promise<CommentView> {
    await this.limiter.check(`community:comment:${userId}`, 30, 60_000);
    const userName = await this.resolveUserName(userId);

    const row = await this.db.first<{
      id: string;
      user_id: string;
      user_name: string;
      target_type: 'note' | 'deck' | 'question';
      target_id: string;
      content: string;
      created_at: string;
    }>(
      `INSERT INTO community_comments (user_id, user_name, target_type, target_id, content)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, user_id, user_name, target_type, target_id, content, created_at`,
      [userId, userName, input.targetType, input.targetId, input.content],
    );
    if (!row) throw validation('Failed to add comment.');

    return {
      id: row.id,
      userId: row.user_id,
      userName: row.user_name,
      targetType: row.target_type,
      targetId: row.target_id,
      content: row.content,
      createdAt: row.created_at,
    };
  }

  /** Lists comments for a given target entity. */
  async listComments(targetType: 'note' | 'deck' | 'question', targetId: string): Promise<CommentView[]> {
    const rows = await this.db.query<{
      id: string;
      user_id: string;
      user_name: string;
      target_type: 'note' | 'deck' | 'question';
      target_id: string;
      content: string;
      created_at: string;
    }>(
      `SELECT id, user_id, user_name, target_type, target_id, content, created_at
       FROM community_comments
       WHERE target_type = $1 AND target_id = $2
       ORDER BY created_at ASC`,
      [targetType, targetId],
    );

    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      userName: r.user_name,
      targetType: r.target_type,
      targetId: r.target_id,
      content: r.content,
      createdAt: r.created_at,
    }));
  }

  // --------------------------------------------------------------------------
  // 6. ASK QUESTIONS (Q&A FORUM & AI TUTOR ANSWERS)
  // --------------------------------------------------------------------------

  /** Posts a community question to peer students and AI tutor. */
  async askQuestion(
    userId: string,
    input: z.infer<typeof askQuestionBody>,
  ): Promise<QuestionView> {
    await this.limiter.check(`community:question:${userId}`, 15, 60_000);
    const userName = await this.resolveUserName(userId);

    const row = await this.db.first<{
      id: string;
      user_id: string;
      user_name: string;
      subject: string;
      title: string;
      content: string;
      upvotes: number;
      answers_count: number;
      resolved: boolean;
      created_at: string;
    }>(
      `INSERT INTO community_questions (user_id, user_name, subject, title, content)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, user_id, user_name, subject, title, content, upvotes, answers_count, resolved, created_at`,
      [userId, userName, input.subject, input.title, input.content],
    );
    if (!row) throw validation('Failed to post question.');

    return {
      id: row.id,
      userId: row.user_id,
      userName: row.user_name,
      subject: row.subject,
      title: row.title,
      content: row.content,
      upvotes: row.upvotes,
      answersCount: row.answers_count,
      resolved: row.resolved,
      createdAt: row.created_at,
    };
  }

  /** Lists questions with optional subject filter. */
  async listQuestions(subject?: string): Promise<QuestionView[]> {
    const rows = subject
      ? await this.db.query<{
          id: string;
          user_id: string;
          user_name: string;
          subject: string;
          title: string;
          content: string;
          upvotes: number;
          answers_count: number;
          resolved: boolean;
          created_at: string;
        }>(
          `SELECT id, user_id, user_name, subject, title, content, upvotes, answers_count, resolved, created_at
           FROM community_questions
           WHERE subject = $1
           ORDER BY created_at DESC
           LIMIT 100`,
          [subject],
        )
      : await this.db.query<{
          id: string;
          user_id: string;
          user_name: string;
          subject: string;
          title: string;
          content: string;
          upvotes: number;
          answers_count: number;
          resolved: boolean;
          created_at: string;
        }>(
          `SELECT id, user_id, user_name, subject, title, content, upvotes, answers_count, resolved, created_at
           FROM community_questions
           ORDER BY created_at DESC
           LIMIT 100`,
        );

    return rows.map((r) => ({
      id: row.id,
      userId: row.user_id,
      userName: row.user_name,
      subject: row.subject,
      title: row.title,
      content: row.content,
      upvotes: row.upvotes,
      answersCount: row.answers_count,
      resolved: row.resolved,
      createdAt: row.created_at,
    }));
  }

  /** Gets question details along with all peer and AI answers. */
  async getQuestion(id: string): Promise<QuestionView> {
    const q = await this.db.first<{
      id: string;
      user_id: string;
      user_name: string;
      subject: string;
      title: string;
      content: string;
      upvotes: number;
      answers_count: number;
      resolved: boolean;
      created_at: string;
    }>(
      `SELECT id, user_id, user_name, subject, title, content, upvotes, answers_count, resolved, created_at
       FROM community_questions
       WHERE id = $1`,
      [id],
    );
    if (!q) throw notFound('Question not found.');

    const answers = await this.db.query<{
      id: string;
      question_id: string;
      user_id: string;
      user_name: string;
      content: string;
      upvotes: number;
      accepted: boolean;
      is_ai_tutor: boolean;
      created_at: string;
    }>(
      `SELECT id, question_id, user_id, user_name, content, upvotes, accepted, is_ai_tutor, created_at
       FROM community_answers
       WHERE question_id = $1
       ORDER BY accepted DESC, upvotes DESC, created_at ASC`,
      [id],
    );

    return {
      id: q.id,
      userId: q.user_id,
      userName: q.user_name,
      subject: q.subject,
      title: q.title,
      content: q.content,
      upvotes: q.upvotes,
      answersCount: q.answers_count,
      resolved: q.resolved,
      createdAt: q.created_at,
      answers: answers.map((a) => ({
        id: a.id,
        questionId: a.question_id,
        userId: a.user_id,
        userName: a.user_name,
        content: a.content,
        upvotes: a.upvotes,
        accepted: a.accepted,
        isAiTutor: a.is_ai_tutor,
        createdAt: a.created_at,
      })),
    };
  }

  /** Posts an answer to a question (peer answer or AI tutor response). */
  async answerQuestion(
    userId: string,
    questionId: string,
    input: z.infer<typeof answerBody>,
  ): Promise<AnswerView> {
    await this.limiter.check(`community:answer:${userId}`, 30, 60_000);
    const isAiTutor = Boolean(input.isAiTutor);
    const userName = isAiTutor ? 'AI Tutor (M3taLearn)' : await this.resolveUserName(userId);

    const question = await this.db.first<{ id: string }>(
      `SELECT id FROM community_questions WHERE id = $1`,
      [questionId],
    );
    if (!question) throw notFound('Question not found.');

    const row = await this.db.first<{
      id: string;
      question_id: string;
      user_id: string;
      user_name: string;
      content: string;
      upvotes: number;
      accepted: boolean;
      is_ai_tutor: boolean;
      created_at: string;
    }>(
      `INSERT INTO community_answers (question_id, user_id, user_name, content, is_ai_tutor)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, question_id, user_id, user_name, content, upvotes, accepted, is_ai_tutor, created_at`,
      [questionId, userId, userName, input.content, isAiTutor],
    );
    if (!row) throw validation('Failed to post answer.');

    await this.db.query(
      `UPDATE community_questions
       SET answers_count = answers_count + 1
       WHERE id = $1`,
      [questionId],
    );

    return {
      id: row.id,
      questionId: row.question_id,
      userId: row.user_id,
      userName: row.user_name,
      content: row.content,
      upvotes: row.upvotes,
      accepted: row.accepted,
      isAiTutor: row.is_ai_tutor,
      createdAt: row.created_at,
    };
  }

  /** Upvotes a question. */
  async upvoteQuestion(id: string): Promise<{ ok: true; upvotes: number }> {
    const row = await this.db.first<{ upvotes: number }>(
      `UPDATE community_questions
       SET upvotes = upvotes + 1
       WHERE id = $1
       RETURNING upvotes`,
      [id],
    );
    if (!row) throw notFound('Question not found.');
    return { ok: true, upvotes: row.upvotes };
  }

  /** Upvotes an answer. */
  async upvoteAnswer(id: string): Promise<{ ok: true; upvotes: number }> {
    const row = await this.db.first<{ upvotes: number }>(
      `UPDATE community_answers
       SET upvotes = upvotes + 1
       WHERE id = $1
       RETURNING upvotes`,
      [id],
    );
    if (!row) throw notFound('Answer not found.');
    return { ok: true, upvotes: row.upvotes };
  }

  /** Accepts an answer as the best/correct solution. Only question author can accept. */
  async acceptAnswer(
    userId: string,
    questionId: string,
    answerId: string,
  ): Promise<{ ok: true; accepted: true }> {
    const question = await this.db.first<{ user_id: string }>(
      `SELECT user_id FROM community_questions WHERE id = $1`,
      [questionId],
    );
    if (!question) throw notFound('Question not found.');
    if (question.user_id !== userId) throw forbidden('Only question author can accept an answer.');

    const answer = await this.db.first<{ id: string }>(
      `SELECT id FROM community_answers WHERE id = $1 AND question_id = $2`,
      [answerId, questionId],
    );
    if (!answer) throw notFound('Answer not found for this question.');

    await this.db.query(
      `UPDATE community_answers
       SET accepted = (id = $1)
       WHERE question_id = $2`,
      [answerId, questionId],
    );

    await this.db.query(
      `UPDATE community_questions
       SET resolved = true
       WHERE id = $1`,
      [questionId],
    );

    return { ok: true, accepted: true };
  }
}
