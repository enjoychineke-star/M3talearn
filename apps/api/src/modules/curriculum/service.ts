import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { LEVEL_NAMES, LEVELS, SUBJECTS, TOPIC_NOTES, topicSeeds, type Level, type SubjectSeed, type TopicNotes, type Track } from './data.js';
import { TopicSearch, type Match } from './search.js';

export const listQuery = z.object({
  subject: z.string().regex(/^[a-z-]{1,40}$/).optional(),
  level: z.enum(LEVELS).optional(),
});
export type ListQuery = z.infer<typeof listQuery>;

export interface CurriculumTopic {
  readonly id: string;
  readonly name: string;
}

export interface CurriculumSubject {
  readonly id: string;
  readonly name: string;
  readonly note: string | null;
  /** The senior streams that usually take it, and whether JAMB offers it. */
  readonly tracks: readonly Track[];
  readonly jamb: boolean;
  readonly levels: ReadonlyArray<{ readonly level: Level; readonly name: string; readonly topics: readonly CurriculumTopic[] }>;
}

export interface CurriculumView {
  readonly levels: ReadonlyArray<{ readonly id: Level; readonly name: string; readonly stage: 'junior' | 'senior' }>;
  readonly subjects: readonly CurriculumSubject[];
}

export interface TopicInfo {
  readonly id: string;
  readonly name: string;
  readonly subjectId: string;
  readonly subjectName: string;
  readonly level: Level;
  readonly levelName: string;
}

export class CurriculumService {
  private readonly searcher = new TopicSearch(TOPIC_NOTES.values());

  constructor(
    private readonly db: Db,
    private readonly subjects: readonly SubjectSeed[] = SUBJECTS,
  ) {}

  /** Makes the tables match the catalogue in code. Safe to run on every start, and from several instances at once. */
  async sync(): Promise<void> {
    const seeds = topicSeeds(this.subjects);
    await this.db.tx(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['curriculum.sync']);
      await tx.query(
        `INSERT INTO curriculum_subjects (id, name, note, position)
         SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::int[])
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, note = EXCLUDED.note, position = EXCLUDED.position`,
        [this.subjects.map((s) => s.id), this.subjects.map((s) => s.name), this.subjects.map((s) => s.note), this.subjects.map((_, i) => i + 1)],
      );
      await tx.query(
        `INSERT INTO curriculum_topics (id, subject_id, level, slug, name, position, active)
         SELECT id, subject_id, level, slug, name, position, true
           FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::int[]) AS t(id, subject_id, level, slug, name, position)
         ON CONFLICT (id) DO UPDATE SET subject_id = EXCLUDED.subject_id, name = EXCLUDED.name, position = EXCLUDED.position, active = true`,
        [seeds.map((t) => t.id), seeds.map((t) => t.subject), seeds.map((t) => t.level), seeds.map((t) => t.slug), seeds.map((t) => t.name), seeds.map((t) => t.position)],
      );
      await tx.query(`UPDATE curriculum_topics SET active = false WHERE active AND NOT (id = ANY($1::text[]))`, [seeds.map((t) => t.id)]);
    });
  }

  /** One topic with its subject and level, or null when there is no such active topic. */
  async find(topicId: string): Promise<TopicInfo | null> {
    if (!/^[a-z]+\.(jss[123]|ss[123])\.[a-z0-9-]+$/.test(topicId)) return null;
    const row = await this.db.first<{ id: string; name: string; subject_id: string; subject_name: string; level: Level }>(
      `SELECT t.id, t.name, t.subject_id, s.name AS subject_name, t.level
         FROM curriculum_topics t JOIN curriculum_subjects s ON s.id = t.subject_id WHERE t.id = $1 AND t.active`,
      [topicId],
    );
    return row ? { id: row.id, name: row.name, subjectId: row.subject_id, subjectName: row.subject_name, level: row.level, levelName: LEVEL_NAMES[row.level] } : null;
  }

  /** The study notes of one topic. */
  notes(topicId: string): TopicNotes | null {
    return TOPIC_NOTES.get(topicId) ?? null;
  }

  /** The topics a sentence is most likely about, best first. */
  search(text: string, level: Level | null, limit?: number): Match[] {
    return this.searcher.find(text, level, limit);
  }

  terms(text: string): string[] {
    return this.searcher.terms(text);
  }

  async list(query: ListQuery): Promise<CurriculumView> {
    const rows = await this.db.query<{ subject_id: string; level: Level; id: string; name: string }>(
      `SELECT t.subject_id, t.level, t.id, t.name
         FROM curriculum_topics t JOIN curriculum_subjects s ON s.id = t.subject_id
        WHERE t.active AND ($1::text IS NULL OR t.subject_id = $1) AND ($2::text IS NULL OR t.level = $2)
        ORDER BY s.position, array_position($3::text[], t.level), t.position`,
      [query.subject ?? null, query.level ?? null, [...LEVELS]],
    );
    const subjects = await this.db.query<{ id: string; name: string; note: string | null }>('SELECT id, name, note FROM curriculum_subjects ORDER BY position');
    const view: CurriculumSubject[] = [];
    for (const subject of subjects) {
      const mine = rows.filter((r) => r.subject_id === subject.id);
      if (mine.length === 0) continue;
      const levels = LEVELS.filter((l) => mine.some((r) => r.level === l)).map((level) => ({
        level,
        name: LEVEL_NAMES[level],
        topics: mine.filter((r) => r.level === level).map((r) => ({ id: r.id, name: r.name })),
      }));
      const known = this.subjects.find((s) => s.id === subject.id);
      view.push({ id: subject.id, name: subject.name, note: subject.note, tracks: known?.tracks ?? [], jamb: known?.jamb ?? false, levels });
    }
    return { levels: LEVELS.map((id) => ({ id, name: LEVEL_NAMES[id], stage: id.startsWith('jss') ? ('junior' as const) : ('senior' as const) })), subjects: view };
  }
}
