import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { notFound } from '../../platform/errors.js';
import { evaluateEssay, type RubricEvaluation } from './rubric.js';

export const createPromptBody = z.object({
  title: z.string().trim().min(3).max(200),
  prompt: z.string().trim().min(10).max(5000),
  subject: z.string().trim().min(2).max(60),
  level: z.string().trim().min(2).max(20),
  maxWords: z.number().int().min(50).max(3000).default(600),
});
export type CreatePromptBody = z.infer<typeof createPromptBody>;

export const submitEssayBody = z.object({
  promptId: z.string().uuid(),
  content: z.string().trim().min(10).max(50_000),
});
export type SubmitEssayBody = z.infer<typeof submitEssayBody>;

export const overrideSubmissionBody = z.object({
  teacherScore: z.number().int().min(0).max(40),
  teacherBand: z.enum(['A', 'B', 'C', 'D', 'F']),
  teacherFeedback: z.string().trim().min(1).max(2000),
});
export type OverrideSubmissionBody = z.infer<typeof overrideSubmissionBody>;

export interface EssayPromptRow {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly subject: string;
  readonly level: string;
  readonly max_words: number;
  readonly created_by: string;
  readonly created_at: Date;
}

export interface EssaySubmissionRow {
  readonly id: string;
  readonly prompt_id: string;
  readonly student_id: string;
  readonly student_name: string;
  readonly content: string;
  readonly word_count: number;
  readonly ai_score: number;
  readonly ai_band: string;
  readonly ai_feedback: RubricEvaluation;
  readonly teacher_score: number | null;
  readonly teacher_band: string | null;
  readonly teacher_feedback: string | null;
  readonly teacher_override: boolean;
  readonly reviewed_by: string | null;
  readonly reviewed_at: Date | null;
  readonly status: 'submitted' | 'marked' | 'reviewed';
  readonly submitted_at: Date;
}

export class EssaysService {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** Creates an essay prompt (by a teacher). */
  async createPrompt(teacherId: string, input: CreatePromptBody): Promise<EssayPromptRow> {
    const row = await this.db.first<EssayPromptRow>(
      `INSERT INTO essay_prompts (title, prompt, subject, level, max_words, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [input.title, input.prompt, input.subject, input.level, input.maxWords, teacherId],
    );
    if (!row) throw new Error('Failed to create essay prompt');
    return row;
  }

  /** Lists active essay prompts. */
  async listPrompts(): Promise<EssayPromptRow[]> {
    return this.db.query<EssayPromptRow>('SELECT * FROM essay_prompts ORDER BY created_at DESC');
  }

  /**
   * Submits a student's essay and automatically marks it against the 4-part rubric,
   * returning criterion scores and an indicative band.
   */
  async submitEssay(studentId: string, studentName: string, input: SubmitEssayBody): Promise<EssaySubmissionRow> {
    const prompt = await this.db.first<EssayPromptRow>('SELECT * FROM essay_prompts WHERE id = $1', [input.promptId]);
    if (!prompt) throw notFound('Essay prompt not found.');

    const wordCount = input.content.trim().split(/\s+/).filter((w) => w.length > 0).length;
    const evaluation = evaluateEssay(input.content, prompt.prompt, prompt.max_words);

    const row = await this.db.first<EssaySubmissionRow>(
      `INSERT INTO essay_submissions (
         prompt_id, student_id, student_name, content, word_count,
         ai_score, ai_band, ai_feedback, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, 'marked')
       RETURNING *`,
      [
        input.promptId,
        studentId,
        studentName,
        input.content,
        wordCount,
        evaluation.totalScore,
        evaluation.band,
        JSON.stringify(evaluation),
      ],
    );
    if (!row) throw new Error('Failed to save essay submission');
    return row;
  }

  /** Gets an essay submission by id (students can only view their own; teachers can view any). */
  async getSubmission(userId: string, role: string, submissionId: string): Promise<EssaySubmissionRow> {
    const row = await this.db.first<EssaySubmissionRow>(
      `SELECT * FROM essay_submissions
        WHERE id = $1 AND ($2 = 'teacher' OR $2 = 'admin' OR student_id = $3)`,
      [submissionId, role, userId],
    );
    if (!row) throw notFound('Essay submission not found.');
    return row;
  }

  /** Lists submissions for a prompt or all submissions for teachers to review. */
  async listForTeacher(promptId?: string): Promise<EssaySubmissionRow[]> {
    return this.db.query<EssaySubmissionRow>(
      `SELECT * FROM essay_submissions
        WHERE ($1::uuid IS NULL OR prompt_id = $1)
        ORDER BY submitted_at DESC`,
      [promptId ?? null],
    );
  }

  /** Allows a teacher to override AI marks and provide finalized grade and feedback. */
  async override(teacherId: string, submissionId: string, input: OverrideSubmissionBody): Promise<EssaySubmissionRow> {
    const row = await this.db.first<EssaySubmissionRow>(
      `UPDATE essay_submissions
          SET teacher_score = $2,
              teacher_band = $3,
              teacher_feedback = $4,
              teacher_override = true,
              reviewed_by = $5,
              reviewed_at = now(),
              status = 'reviewed'
        WHERE id = $1
        RETURNING *`,
      [submissionId, input.teacherScore, input.teacherBand, input.teacherFeedback, teacherId],
    );
    if (!row) throw notFound('Essay submission not found.');
    return row;
  }
}
