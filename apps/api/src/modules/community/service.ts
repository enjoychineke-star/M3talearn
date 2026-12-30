import { z } from 'zod';
import { UUID_RE } from '../../platform/crypto.js';
import type { Db } from '../../platform/db.js';
import { AppError, conflict, forbidden, notFound, rateLimited, validation } from '../../platform/errors.js';
import { LEVELS, type Level } from '../../platform/levels.js';
import type { Principal } from '../../platform/principal.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AdminApi } from '../admin/index.js';
import type { AuthApi, Profile } from '../auth/index.js';
import type { CurriculumApi } from '../curriculum/index.js';
import type { FlashcardsApi } from '../flashcards/index.js';
import type { NotesApi } from '../notes/index.js';
import type { Notifications } from '../notifications/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import { check } from './safety.js';

const PAGE = 20;
const DAY = 86_400_000;
const MAX_SHARED_NOTE = 8000;
const MAX_SHARED_CARDS = 100;
const REPORTS_TO_HIDE = 3;
const KEEP_DELETED_DAYS = 30;
const CHALLENGE_DAYS = 14;
const PER_DAY = { post: 10, answer: 40, report: 20, vote: 300 } as const;

const clean = (max: number) => z.string().trim().max(max, `Keep it under ${String(max)} characters.`).refine((s) => !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(s.replace(/\r/g, '')), 'This contains a character that cannot be saved.');
const subject = z.string().min(1, 'Choose a subject.').max(60);
const id = z.string().uuid();

export const KINDS = ['question', 'note', 'deck', 'challenge'] as const;
export const postBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('question'), subject, title: clean(200).pipe(z.string().min(5, 'Write your question (at least 5 characters).')), body: clean(3000).default('') }).strict(),
  z.object({ kind: z.literal('note'), subject, noteId: id }).strict(),
  z.object({ kind: z.literal('deck'), subject, deckId: id }).strict(),
  z.object({ kind: z.literal('challenge'), quizId: id }).strict(),
]);
export const answerBody = z.object({ body: clean(3000).pipe(z.string().min(2, 'Write your answer.')) }).strict();
export const feedQuery = z.object({
  kind: z.enum(['', ...KINDS]).default(''),
  subject: z.string().max(60).default(''),
  level: z.enum(['', ...LEVELS]).default(''),
  mine: z.enum(['', '1']).default(''),
  before: z.coerce.number().int().min(1).optional(),
});
export const targetBody = z.object({ type: z.enum(['post', 'answer']), id }).strict();
export const reportBody = targetBody.extend({ reason: z.enum(['unsafe', 'rude', 'personal', 'spam']), detail: clean(500).default('') }).strict();
export const reviewBody = targetBody.extend({ action: z.enum(['keep', 'remove']), muteDays: z.union([z.literal(0), z.literal(7), z.literal(30), z.literal(3650)]).default(0) }).strict();
export type PostBody = z.infer<typeof postBody>;
type Target = z.infer<typeof targetBody>;
type Status = 'visible' | 'held' | 'hidden' | 'removed' | 'deleted';

interface PostRow {
  id: string;
  seq: number;
  author_id: string;
  kind: (typeof KINDS)[number];
  subject: string;
  level: Level | null;
  title: string;
  body: string;
  cards: Array<{ front: string; back: string }> | null;
  topic_id: string | null;
  correct: number | null;
  total: number | null;
  accepted_answer: string | null;
  status: Status;
  created_at: Date;
  helpful?: number;
  mine?: boolean;
  answers?: number;
}
interface AnswerRow { id: string; post_id: string; author_id: string; body: string; status: Status; created_at: Date; helpful: number; mine: boolean }

/** All that is ever shown of a person: a first name and a class. */
interface Author { readonly name: string; readonly level: Level | null; readonly teacher: boolean; readonly me: boolean }

export interface CommunityDeps {
  readonly db: Db;
  readonly limiter: RateLimiter;
  readonly auth: Pick<AuthApi, 'profiles' | 'adminContacts'>;
  readonly admin: Pick<AdminApi, 'audit'>;
  readonly notes: Pick<NotesApi, 'get' | 'create'>;
  readonly flashcards: FlashcardsApi;
  readonly quizzes: Pick<QuizzesApi, 'topics' | 'finished' | 'start'>;
  readonly curriculum: Pick<CurriculumApi, 'subjects'>;
  readonly notifications: Pick<Notifications, 'sendSafetyAlert'>;
  readonly publicUrl: string;
  readonly now: () => Date;
}

/** Hides both people of a block from each other. $1 is always the reader. */
const NOT_BLOCKED = (author: string): string => `NOT EXISTS (SELECT 1 FROM community_blocks b WHERE (b.user_id = $1 AND b.blocked_id = ${author}) OR (b.user_id = ${author} AND b.blocked_id = $1))`;
const HELD = { held: true, message: 'Thank you for writing this. It is not on the page: only the M3taLearn team can see it. If you or someone else is in danger, please tell an adult you trust now, or call 112, the free emergency number. You are not in trouble, and you do not have to face this alone.' } as const;
const firstName = (name: string): string => name.trim().split(/\s+/)[0]?.slice(0, 30) || 'Student';

export class CommunityService {
  constructor(private readonly d: CommunityDeps) {}

  // -- reading ------------------------------------------------------------------------------------------------------

  async home(who: Principal) {
    const member = await this.d.db.first<{ agreed_at: Date | null; muted_until: Date | null }>('SELECT agreed_at, muted_until FROM community_members WHERE user_id = $1', [who.userId]);
    const muted = member?.muted_until && member.muted_until > this.d.now() ? member.muted_until.toISOString() : null;
    return { agreed: Boolean(member?.agreed_at), mutedUntil: muted, subjects: this.subjectsFor(who.level), helpers: await this.helpers(who) };
  }

  /** What a student's stage studies: Physics is no choice for JSS 1, nor Basic Science for SS 1. Everything for anyone else. */
  private subjectsFor(level: Level | null): string[] {
    const stage = level?.replace(/\d/, '');
    return this.d.curriculum.subjects().filter((s) => !stage || s.levels.some((l) => l.replace(/\d/, '') === stage)).map((s) => s.name);
  }

  /** This week's most helpful students: one point for each "this helped", three for an answer the asker chose. */
  private async helpers(who: Principal): Promise<Array<Author & { points: number }>> {
    const rows = await this.d.db.query<{ author_id: string; points: number }>(
      `SELECT author_id, sum(points)::int AS points FROM (
         SELECT a.author_id, 1 AS points FROM community_votes v JOIN community_answers a ON a.id = v.target_id JOIN community_posts p ON p.id = a.post_id
          WHERE v.created_at > $2 AND a.status = 'visible' AND p.status = 'visible'
         UNION ALL
         SELECT a.author_id, 3 FROM community_posts p JOIN community_answers a ON a.id = p.accepted_answer
          WHERE a.created_at > $2 AND a.status = 'visible' AND p.status = 'visible') s
        WHERE ${NOT_BLOCKED('s.author_id')} GROUP BY author_id ORDER BY points DESC, author_id LIMIT 30`,
      [who.userId, new Date(this.d.now().getTime() - 7 * DAY)],
    );
    const people = await this.d.auth.profiles(rows.map((r) => r.author_id));
    return rows.filter((r) => people.get(r.author_id)?.role === 'student').slice(0, 5).map((r) => ({ ...author(people, r.author_id, who), points: r.points }));
  }

  async feed(who: Principal, q: z.infer<typeof feedQuery>) {
    const rows = await this.d.db.query<PostRow>(
      `SELECT p.id, p.seq, p.author_id, p.kind, p.subject, p.level, p.title, left(p.body, 280) AS body, p.cards, p.topic_id, p.correct, p.total, p.accepted_answer, p.status, p.created_at,
              (SELECT count(*) FROM community_votes v WHERE v.target_id = p.id) AS helpful,
              EXISTS (SELECT 1 FROM community_votes v WHERE v.target_id = p.id AND v.user_id = $1) AS mine,
              CASE WHEN p.kind = 'challenge' THEN (SELECT count(*) FROM community_tries t WHERE t.post_id = p.id)
                   ELSE (SELECT count(*) FROM community_answers a WHERE a.post_id = p.id AND a.status = 'visible') END AS answers
         FROM community_posts p
        WHERE CASE WHEN $2 THEN p.author_id = $1 AND p.status <> 'deleted' ELSE p.status = 'visible' AND ${NOT_BLOCKED('p.author_id')} END
          AND ($3 = '' OR p.kind = $3) AND ($4 = '' OR p.subject = $4) AND ($5 = '' OR p.level = $5) AND ($6::bigint IS NULL OR p.seq < $6)
        ORDER BY p.seq DESC LIMIT ${String(PAGE + 1)}`,
      [who.userId, q.mine === '1', q.kind, q.subject, q.level, q.before ?? null],
    );
    const shown = rows.slice(0, PAGE);
    const people = await this.d.auth.profiles(shown.map((r) => r.author_id));
    return { posts: shown.map((r) => summary(r, people, who)), next: rows.length > PAGE ? (shown.at(-1)?.seq ?? null) : null };
  }

  async post(who: Principal, postId: string) {
    const row = await this.visible(who, postId);
    const [votes, answers] = await Promise.all([
      this.d.db.first<{ helpful: number; mine: boolean }>('SELECT count(*) AS helpful, coalesce(bool_or(user_id = $2), false) AS mine FROM community_votes WHERE target_id = $1', [row.id, who.userId]),
      this.d.db.query<AnswerRow>(
        `SELECT a.*, (SELECT count(*) FROM community_votes v WHERE v.target_id = a.id) AS helpful, EXISTS (SELECT 1 FROM community_votes v WHERE v.target_id = a.id AND v.user_id = $1) AS mine
           FROM community_answers a WHERE a.post_id = $2 AND a.status = 'visible' AND ${NOT_BLOCKED('a.author_id')} ORDER BY a.created_at, a.id LIMIT 200`,
        [who.userId, row.id],
      ),
    ]);
    const challenge = row.kind === 'challenge' ? await this.results(who, row) : null;
    const people = await this.d.auth.profiles([row.author_id, ...answers.map((a) => a.author_id)]);
    // The chosen answer first, then the ones that helped most.
    answers.sort((a, b) => Number(b.id === row.accepted_answer) - Number(a.id === row.accepted_answer) || b.helpful - a.helpful);
    return {
      post: { ...summary({ ...row, helpful: votes?.helpful ?? 0, mine: votes?.mine ?? false, answers: challenge?.results.length ?? answers.length }, people, who), body: row.body, cards: row.cards },
      answers: answers.map((a) => ({ id: a.id, body: a.body, author: author(people, a.author_id, who), createdAt: a.created_at.toISOString(), helpful: a.helpful, voted: a.mine, accepted: a.id === row.accepted_answer })),
      challenge,
    };
  }

  /** How everyone who took a challenge did, from the quizzes they really finished. */
  // Out of the whole challenge, so stopping early never looks better than finishing.
  private async results(who: Principal, post: PostRow) {
    const tries = await this.d.db.query<{ user_id: string; quiz_id: string; started_at: Date }>(`SELECT t.user_id, t.quiz_id, t.started_at FROM community_tries t WHERE t.post_id = $2 AND ${NOT_BLOCKED('t.user_id')} ORDER BY t.started_at DESC LIMIT 200`, [who.userId, post.id]);
    const wanted = new Set(tries.map((t) => t.quiz_id));
    const done = tries.length === 0 || !post.topic_id ? [] : (await this.d.quizzes.finished(tries.map((t) => t.user_id), [post.topic_id], post.created_at)).filter((f) => wanted.has(f.quizId));
    const people = await this.d.auth.profiles(done.map((f) => f.userId));
    const results = done.map((f) => ({ ...author(people, f.userId, who), correct: f.correct, total: post.total ?? f.total })).sort((a, b) => b.correct - a.correct);
    return { results: results.slice(0, 20), mine: results.find((r) => r.me) ?? null, started: tries.some((t) => t.user_id === who.userId) };
  }

  /** Quizzes good enough to challenge others with: finished lately, on one topic. */
  async challengeable(who: Principal) {
    const topics = new Map((await this.d.quizzes.topics()).map((t) => [t.id, t]));
    const done = await this.d.quizzes.finished([who.userId], [...topics.keys()], new Date(this.d.now().getTime() - CHALLENGE_DAYS * DAY));
    return {
      quizzes: done.sort((a, b) => b.finishedAt.getTime() - a.finishedAt.getTime()).slice(0, 10).map((f) => ({ quizId: f.quizId, topic: topics.get(f.topicId)?.name ?? '', subject: topics.get(f.topicId)?.subject ?? '', correct: f.correct, total: f.total, finishedAt: f.finishedAt.toISOString() })),
    };
  }

  // -- writing ------------------------------------------------------------------------------------------------------

  async agree(who: Principal): Promise<{ agreed: true }> {
    await this.d.db.query('INSERT INTO community_members (user_id, agreed_at) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET agreed_at = coalesce(community_members.agreed_at, EXCLUDED.agreed_at)', [who.userId, this.d.now()]);
    return { agreed: true };
  }

  async create(who: Principal, input: PostBody): Promise<{ id: string } | typeof HELD> {
    await this.mayWrite(who);
    const draft = await this.draft(who, input);
    const verdict = check(draft.title, draft.body, ...(draft.cards ?? []).flatMap((c) => [c.front, c.back]));
    if (verdict.ok === false) throw validation(verdict.message, input.kind === 'question' ? { body: verdict.message } : undefined);
    await this.allow(who, 'post');
    const now = this.d.now();
    return this.d.db.tx(async (tx) => {
      const row = await tx.first<{ id: string }>(
        `INSERT INTO community_posts (author_id, kind, subject, level, title, body, cards, topic_id, correct, total, status, created_at, status_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $12) RETURNING id`,
        [who.userId, input.kind, draft.subject, draft.level, draft.title, draft.body, draft.cards ? JSON.stringify(draft.cards) : null, draft.topicId ?? null, draft.correct ?? null, draft.total ?? null, verdict.ok === 'hold' ? 'held' : 'visible', now],
      );
      if (!row) throw new Error('post insert failed');
      if (verdict.ok !== 'hold') return row;
      await this.alarm(tx, { type: 'post', id: row.id });
      return HELD;
    });
  }

  private async draft(who: Principal, input: PostBody): Promise<{ subject: string; level: Level | null; title: string; body: string; cards?: Array<{ front: string; back: string }>; topicId?: string; correct?: number; total?: number }> {
    if (input.kind === 'challenge') {
      const topics = new Map((await this.d.quizzes.topics()).map((t) => [t.id, t]));
      const quiz = (await this.d.quizzes.finished([who.userId], [...topics.keys()], new Date(this.d.now().getTime() - CHALLENGE_DAYS * DAY))).find((f) => f.quizId === input.quizId);
      const topic = quiz && topics.get(quiz.topicId);
      if (!quiz || !topic) throw notFound('That quiz cannot be used. Choose one you finished in the last two weeks.');
      const again = await this.d.db.first(`SELECT 1 FROM community_posts WHERE author_id = $1 AND kind = 'challenge' AND topic_id = $2 AND status = 'visible' AND created_at > $3`, [who.userId, topic.id, new Date(this.d.now().getTime() - 7 * DAY)]);
      if (again) throw conflict('You already have a challenge on this topic this week.');
      return { subject: topic.subject, level: topic.level, title: topic.name, body: '', topicId: topic.id, correct: quiz.correct, total: quiz.total };
    }
    if (!this.d.curriculum.subjects().some((s) => s.name === input.subject)) throw validation('Choose a subject.', { subject: 'Choose a subject.' });
    const base = { subject: input.subject, level: who.level };
    if (input.kind === 'question') return { ...base, title: input.title, body: input.body };
    if (input.kind === 'note') {
      const note = await this.d.notes.get(who.userId, input.noteId);
      if (note.body.trim().length < 20) throw validation('This note is too short to share.');
      if (note.body.length > MAX_SHARED_NOTE) throw validation(`This note is too long to share (${String(MAX_SHARED_NOTE)} characters at most). Split it into two.`);
      return { ...base, title: note.title, body: note.body };
    }
    const deck = await this.d.flashcards.read(who.userId, input.deckId);
    if (deck.cards.length < 3) throw validation('Add at least 3 cards to this deck before sharing it.');
    if (deck.cards.length > MAX_SHARED_CARDS) throw validation(`A shared deck holds ${String(MAX_SHARED_CARDS)} cards at most.`);
    return { ...base, title: deck.title, body: '', cards: [...deck.cards] };
  }

  async answer(who: Principal, postId: string, text: string): Promise<{ id: string } | typeof HELD> {
    await this.mayWrite(who);
    const post = await this.visible(who, postId);
    if (post.kind === 'challenge') throw conflict('Take the challenge instead of answering it.');
    if (post.status !== 'visible') throw notFound('That post is no longer here.');
    const verdict = check(text);
    if (verdict.ok === false) throw validation(verdict.message, { body: verdict.message });
    await this.allow(who, 'answer');
    return this.d.db.tx(async (tx) => {
      const row = await tx.first<{ id: string }>('INSERT INTO community_answers (post_id, author_id, body, status, created_at, status_at) VALUES ($1, $2, $3, $4, $5, $5) RETURNING id', [post.id, who.userId, text, verdict.ok === 'hold' ? 'held' : 'visible', this.d.now()]);
      if (!row) throw new Error('answer insert failed');
      if (verdict.ok !== 'hold') return row;
      await this.alarm(tx, { type: 'answer', id: row.id });
      return HELD;
    });
  }

  /** The person who asked picks the answer that solved it. Choosing it again takes the choice back. */
  async accept(who: Principal, answerId: string): Promise<{ accepted: boolean }> {
    const row = await this.d.db.first<{ post_id: string; author_id: string; asker: string; accepted_answer: string | null; kind: string }>(
      `SELECT a.post_id, a.author_id, p.author_id AS asker, p.accepted_answer, p.kind FROM community_answers a JOIN community_posts p ON p.id = a.post_id WHERE a.id = $1 AND a.status = 'visible' AND p.status = 'visible'`, [answerId]);
    if (!row || row.asker !== who.userId || row.kind !== 'question') throw notFound('That answer is no longer here.');
    if (row.author_id === who.userId) throw conflict('You cannot choose your own answer.');
    const accepted = row.accepted_answer !== answerId;
    await this.d.db.query('UPDATE community_posts SET accepted_answer = $2 WHERE id = $1', [row.post_id, accepted ? answerId : null]);
    return { accepted };
  }

  async vote(who: Principal, target: Target): Promise<{ voted: boolean; helpful: number }> {
    const found = await this.target(who, target);
    if (found.author_id === who.userId) throw conflict('You cannot mark your own work as helpful.');
    await this.allow(who, 'vote');
    const gone = await this.d.db.first('DELETE FROM community_votes WHERE target_id = $1 AND user_id = $2 RETURNING user_id', [target.id, who.userId]);
    if (!gone) await this.d.db.query('INSERT INTO community_votes (target_id, user_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [target.id, who.userId, this.d.now()]);
    return { voted: !gone, helpful: (await this.d.db.first<{ n: number }>('SELECT count(*) AS n FROM community_votes WHERE target_id = $1', [target.id]))?.n ?? 0 };
  }

  /** Copies a shared note or deck into the student's own. */
  async save(who: Principal, postId: string): Promise<{ kind: 'note' | 'deck'; id: string }> {
    const post = await this.visible(who, postId);
    if (post.kind === 'note') return { kind: 'note', id: (await this.d.notes.create(who.userId, { title: post.title.slice(0, 120), body: post.body })).id };
    if (post.kind === 'deck' && post.cards) return { kind: 'deck', id: (await this.d.flashcards.add(who.userId, { title: post.title.slice(0, 120), cards: post.cards })).id };
    throw conflict('Only notes and flashcards can be saved.');
  }

  /** Starts the quiz behind a challenge. Everyone gets one go. */
  async take(who: Principal, postId: string): Promise<{ quizId: string }> {
    await this.mayWrite(who);
    const post = await this.visible(who, postId);
    if (post.kind !== 'challenge' || !post.topic_id || !post.total) throw conflict('This is not a challenge.');
    if (post.author_id === who.userId) throw conflict('This is your own challenge.');
    if (await this.d.db.first('SELECT 1 FROM community_tries WHERE post_id = $1 AND user_id = $2', [post.id, who.userId])) throw conflict('You have already taken this challenge.');
    const { quizId } = await this.d.quizzes.start(who.userId, post.topic_id, post.total);
    const now = this.d.now();
    // After a double click the later quiz is the one that is open, so that is the one to remember.
    const kept = await this.d.db.first(
      `INSERT INTO community_tries (post_id, user_id, quiz_id, started_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (post_id, user_id) DO UPDATE SET quiz_id = EXCLUDED.quiz_id WHERE community_tries.started_at > $5 RETURNING quiz_id`,
      [post.id, who.userId, quizId, now, new Date(now.getTime() - 10_000)],
    );
    if (!kept) throw conflict('You have already taken this challenge.');
    return { quizId };
  }

  async remove(who: Principal, target: Target): Promise<{ ok: true }> {
    const row = await this.d.db.first(`UPDATE ${table(target)} SET status = 'deleted', status_at = $3 WHERE id = $1 AND author_id = $2 AND status IN ('visible', 'hidden') RETURNING id`, [target.id, who.userId, this.d.now()]);
    if (!row) throw notFound('That is no longer here.');
    return { ok: true };
  }

  // -- safety -------------------------------------------------------------------------------------------------------

  async report(who: Principal, input: z.infer<typeof reportBody>): Promise<{ hidden: boolean }> {
    const found = await this.target(who, input);
    if (found.author_id === who.userId) throw conflict('This is your own. You can delete it instead.');
    await this.allow(who, 'report');
    const now = this.d.now();
    return this.d.db.tx(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`community:report:${input.id}`]);
      await tx.query(
        `INSERT INTO community_reports (reporter_id, target_type, target_id, reason, detail, created_at) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (reporter_id, target_id) DO UPDATE SET reason = EXCLUDED.reason, detail = EXCLUDED.detail, created_at = EXCLUDED.created_at, closed_at = NULL`,
        [who.userId, input.type, input.id, input.reason, input.detail, now],
      );
      const open = (await tx.first<{ n: number }>('SELECT count(*) AS n FROM community_reports WHERE target_id = $1 AND closed_at IS NULL', [input.id]))?.n ?? 0;
      let hidden = false;
      if (input.reason === 'unsafe' || open >= REPORTS_TO_HIDE) hidden = Boolean(await tx.first(`UPDATE ${table(input)} SET status = 'hidden', status_at = $2 WHERE id = $1 AND status = 'visible' AND NOT reviewed RETURNING id`, [input.id, now]));
      if (input.reason === 'unsafe') await this.alert(tx);
      return { hidden };
    });
  }

  /** Two people who no longer see each other here. Aimed at a post or answer, so no one ever handles a person's id. */
  async block(who: Principal, target: Target): Promise<{ ok: true }> {
    const found = await this.target(who, target);
    if (found.author_id === who.userId) throw conflict('You cannot block yourself.');
    await this.d.db.query('INSERT INTO community_blocks (user_id, blocked_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [who.userId, found.author_id, this.d.now()]);
    return { ok: true };
  }

  async blocks(who: Principal) {
    const rows = await this.d.db.query<{ blocked_id: string; created_at: Date }>('SELECT blocked_id, created_at FROM community_blocks WHERE user_id = $1 ORDER BY created_at DESC, blocked_id', [who.userId]);
    const people = await this.d.auth.profiles(rows.map((r) => r.blocked_id));
    // The time it was made stands for the person: ids stay on the server.
    return { blocked: rows.map((r) => ({ key: String(r.created_at.getTime()), ...author(people, r.blocked_id, who) })) };
  }

  async unblock(who: Principal, key: number): Promise<{ ok: true }> {
    await this.d.db.query(`DELETE FROM community_blocks WHERE user_id = $1 AND date_trunc('milliseconds', created_at) = $2`, [who.userId, new Date(key)]);
    return { ok: true };
  }

  /** Text that was held back: it goes to the admins as if someone had reported it. */
  private async alarm(tx: Db, target: Target): Promise<void> {
    await tx.query(`INSERT INTO community_reports (reporter_id, target_type, target_id, reason, detail, created_at) VALUES (NULL, $1, $2, 'unsafe', 'Held back by the site: the words may mean someone is in danger.', $3)`, [target.type, target.id, this.d.now()]);
    await this.alert(tx);
  }

  /** Writes to the admins, at most once in 15 minutes. */
  private async alert(tx: Db): Promise<void> {
    if (!(await this.d.limiter.hit('community:alert', 1, 900)).allowed) return;
    for (const to of await this.d.auth.adminContacts()) await this.d.notifications.sendSafetyAlert(tx, to, `${this.d.publicUrl}/dashboard?tab=community`);
  }

  // -- admins -------------------------------------------------------------------------------------------------------

  /** What waits for a decision, the most urgent first. Admins see full names, because they may have to act on them. */
  async queue() {
    const rows = await this.d.db.query<{ target_type: 'post' | 'answer'; target_id: string; unsafe: boolean; reports: Array<{ reason: string; detail: string; by: 'site' | 'user' }>; first_at: Date }>(
      `SELECT target_type, target_id, bool_or(reason = 'unsafe') AS unsafe, min(created_at) AS first_at,
              json_agg(json_build_object('reason', reason, 'detail', detail, 'by', CASE WHEN reporter_id IS NULL THEN 'site' ELSE 'user' END) ORDER BY created_at) AS reports
         FROM community_reports WHERE closed_at IS NULL GROUP BY target_type, target_id ORDER BY unsafe DESC, first_at LIMIT 100`);
    const of = (type: 'post' | 'answer') => rows.filter((r) => r.target_type === type).map((r) => r.target_id);
    const [posts, answers] = await Promise.all([
      this.d.db.query<PostRow>('SELECT * FROM community_posts WHERE id = ANY($1::uuid[])', [of('post')]),
      this.d.db.query<{ id: string; author_id: string; body: string; status: Status; created_at: Date; title: string }>('SELECT a.id, a.author_id, a.body, a.status, a.created_at, p.title FROM community_answers a JOIN community_posts p ON p.id = a.post_id WHERE a.id = ANY($1::uuid[])', [of('answer')]),
    ]);
    const people = await this.d.auth.profiles([...posts, ...answers].map((x) => x.author_id));
    return {
      items: rows.flatMap((r) => {
        const post = posts.find((p) => p.id === r.target_id);
        const found = post ?? answers.find((a) => a.id === r.target_id);
        if (!found) return [];
        const person = people.get(found.author_id);
        const text = post ? [post.body, ...(post.cards ?? []).map((c) => `${c.front}\n${c.back}`)].filter(Boolean).join('\n\n') : found.body;
        return [{ type: r.target_type, id: r.target_id, title: found.title, text, status: found.status, unsafe: r.unsafe, author: person?.name ?? 'Former user', level: person?.level ?? null, teacher: person?.role === 'teacher', createdAt: found.created_at.toISOString(), reports: r.reports }];
      }),
      muted: await this.muted(),
    };
  }

  private async muted() {
    const rows = await this.d.db.query<{ user_id: string; muted_until: Date }>('SELECT user_id, muted_until FROM community_members WHERE muted_until > $1 ORDER BY muted_until LIMIT 100', [this.d.now()]);
    const people = await this.d.auth.profiles(rows.map((r) => r.user_id));
    return rows.map((r) => ({ id: r.user_id, name: people.get(r.user_id)?.name ?? 'Former user', until: r.muted_until.toISOString() }));
  }

  async review(actor: Principal, input: z.infer<typeof reviewBody>): Promise<{ ok: true }> {
    const now = this.d.now();
    return this.d.db.tx(async (tx) => {
      const found = await tx.first<{ author_id: string; status: Status }>(`SELECT author_id, status FROM ${table(input)} WHERE id = $1 FOR UPDATE`, [input.id]);
      if (!found) throw notFound('That is no longer here.');
      // Something its author deleted stays deleted, whatever is decided.
      if (found.status !== 'deleted') {
        await tx.query(`UPDATE ${table(input)} SET status = $2, reviewed = true, status_at = $3 WHERE id = $1`, [input.id, input.action === 'keep' ? 'visible' : 'removed', now]);
      }
      if (input.action === 'remove' && input.type === 'answer') await tx.query('UPDATE community_posts SET accepted_answer = NULL WHERE accepted_answer = $1', [input.id]);
      await tx.query('UPDATE community_reports SET closed_at = $2 WHERE target_id = $1 AND closed_at IS NULL', [input.id, now]);
      const name = (await this.d.auth.profiles([found.author_id])).get(found.author_id)?.name ?? 'a former user';
      if (input.muteDays > 0) {
        await tx.query('INSERT INTO community_members (user_id, muted_until) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET muted_until = EXCLUDED.muted_until', [found.author_id, new Date(now.getTime() + input.muteDays * DAY)]);
      }
      await this.d.admin.audit(tx, actor, `${input.action === 'keep' ? 'Kept' : 'Removed'} a community ${input.type} by ${name}${input.muteDays > 0 ? ` and stopped them posting ${input.muteDays > 365 ? 'for good' : `for ${String(input.muteDays)} days`}` : ''}`);
      return { ok: true };
    });
  }

  async unmute(actor: Principal, userId: string): Promise<{ ok: true }> {
    if (!UUID_RE.test(userId)) throw notFound();
    const row = await this.d.db.first('UPDATE community_members SET muted_until = NULL WHERE user_id = $1 AND muted_until IS NOT NULL RETURNING user_id', [userId]);
    if (row) await this.d.admin.audit(this.d.db, actor, `Let ${(await this.d.auth.profiles([userId])).get(userId)?.name ?? 'a former user'} post in the community again`);
    return { ok: true };
  }

  /** Wipes what was deleted or removed a while ago, except what an admin still has to look at. */
  async purge(): Promise<void> {
    const old = new Date(this.d.now().getTime() - KEEP_DELETED_DAYS * DAY);
    for (const name of ['community_answers', 'community_posts'] as const) {
      await this.d.db.query(`DELETE FROM ${name} x WHERE status IN ('deleted', 'removed') AND status_at < $1 AND NOT EXISTS (SELECT 1 FROM community_reports r WHERE r.target_id = x.id AND r.closed_at IS NULL)`, [old]);
    }
    await this.d.db.query(`DELETE FROM community_reports r WHERE closed_at < $1 AND NOT EXISTS (SELECT 1 FROM community_posts p WHERE p.id = r.target_id) AND NOT EXISTS (SELECT 1 FROM community_answers a WHERE a.id = r.target_id)`, [old]);
    await this.d.db.query('DELETE FROM community_votes v WHERE NOT EXISTS (SELECT 1 FROM community_posts p WHERE p.id = v.target_id) AND NOT EXISTS (SELECT 1 FROM community_answers a WHERE a.id = v.target_id)');
  }

  // -- shared checks ------------------------------------------------------------------------------------------------

  /** A post this person may read: a visible one by nobody they have blocked, or their own. Anything else does not exist. */
  private async visible(who: Principal, postId: string): Promise<PostRow> {
    const row = UUID_RE.test(postId)
      ? await this.d.db.first<PostRow>(`SELECT p.* FROM community_posts p WHERE p.id = $2 AND ((p.status = 'visible' AND ${NOT_BLOCKED('p.author_id')}) OR (p.author_id = $1 AND p.status <> 'deleted'))`, [who.userId, postId])
      : undefined;
    if (!row) throw notFound('That post is no longer here.');
    return row;
  }

  private async target(who: Principal, target: Target): Promise<{ author_id: string }> {
    if (target.type === 'post') return this.visible(who, target.id);
    const row = await this.d.db.first<{ author_id: string; post_id: string }>(`SELECT a.author_id, a.post_id FROM community_answers a WHERE a.id = $2 AND a.status = 'visible' AND ${NOT_BLOCKED('a.author_id')}`, [who.userId, target.id]);
    if (!row) throw notFound('That answer is no longer here.');
    await this.visible(who, row.post_id);
    return row;
  }

  private async mayWrite(who: Principal): Promise<void> {
    const member = await this.d.db.first<{ agreed_at: Date | null; muted_until: Date | null }>('SELECT agreed_at, muted_until FROM community_members WHERE user_id = $1', [who.userId]);
    if (member?.muted_until && member.muted_until > this.d.now()) throw forbidden('You cannot post at the moment, because something you wrote broke the community rules. You can still read.');
    if (!member?.agreed_at) throw new AppError(409, 'conflict', 'Read and accept the community rules first.');
  }

  private async allow(who: Principal, what: keyof typeof PER_DAY): Promise<void> {
    const gate = await this.d.limiter.hit(`community:${what}:${who.userId}`, PER_DAY[what], 86_400);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
  }
}

const table = (target: Pick<Target, 'type'>): 'community_posts' | 'community_answers' => (target.type === 'post' ? 'community_posts' : 'community_answers');

function author(people: Map<string, Profile>, userId: string, who: Principal): Author {
  const person = people.get(userId);
  return { name: person ? firstName(person.name) : 'Former student', level: person?.level ?? null, teacher: person?.role === 'teacher', me: userId === who.userId };
}

const summary = (r: PostRow, people: Map<string, Profile>, who: Principal) => ({
  id: r.id, kind: r.kind, subject: r.subject, level: r.level, title: r.title, body: r.body, cardCount: r.cards?.length ?? 0, correct: r.correct, total: r.total,
  solved: r.accepted_answer !== null, status: r.status, createdAt: r.created_at.toISOString(), helpful: r.helpful ?? 0, voted: r.mine ?? false, answers: r.answers ?? 0, author: author(people, r.author_id, who),
});
