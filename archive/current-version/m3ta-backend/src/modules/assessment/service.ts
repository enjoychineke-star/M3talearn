import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { notFound, validation } from '../../platform/errors.js';
import type { RateLimiter } from '../../platform/rate-limit.js';

export const topicRatingSchema = z.object({
  subject: z.string().min(1).max(60),
  topicId: z.string().min(1).max(120),
  topicName: z.string().min(1).max(120),
  rating: z.enum(['best', 'good', 'difficult']),
});

export const assessmentSubmissionBody = z.object({
  studentName: z.string().min(1).max(120),
  age: z.number().int().min(5).max(99).optional(),
  religion: z.string().max(100).optional(),
  address: z.string().max(250).optional(),
  gradeLevel: z.string().min(1).max(30),
  pastResultsAvailable: z.boolean().default(false),
  bestSubjectsOrder: z.array(z.string().min(1).max(60)).default([]),
  careerInterest: z.string().min(1).max(150),
  hasPersonalTimetable: z.boolean().default(false),
  studyDurationMinutes: z.number().int().min(15).max(480).default(60),
  preferredStudyPeriod: z.enum(['morning', 'afternoon', 'evening', 'night']).default('evening'),
  familyValues: z.string().max(1000).optional(),
  friendshipValues: z.string().max(1000).optional(),
  hobbies: z.string().max(1000).optional(),
  talents: z.string().max(1000).optional(),
  homeChores: z.string().max(1000).optional(),
  culturalBooks: z.string().max(2000).optional(),
  goalsEvaluation: z.string().max(3000).optional(),
  assessmentSummary: z.string().max(3000).optional(),
  planGoalSetting: z.string().max(3000).optional(),
  topicRatings: z.array(topicRatingSchema).default([]),
});

export type AssessmentInput = z.infer<typeof assessmentSubmissionBody>;
export type TopicRating = z.infer<typeof topicRatingSchema>;

export interface AssessmentView {
  id: string;
  userId: string;
  studentName: string;
  age: number | null;
  religion: string | null;
  address: string | null;
  gradeLevel: string;
  pastResultsAvailable: boolean;
  bestSubjectsOrder: string[];
  careerInterest: string;
  hasPersonalTimetable: boolean;
  studyDurationMinutes: number;
  preferredStudyPeriod: 'morning' | 'afternoon' | 'evening' | 'night';
  familyValues: string | null;
  friendshipValues: string | null;
  hobbies: string | null;
  talents: string | null;
  homeChores: string | null;
  culturalBooks: string | null;
  goalsEvaluation: string | null;
  assessmentSummary: string | null;
  planGoalSetting: string | null;
  topicRatings: TopicRating[];
  createdAt: string;
  updatedAt: string;
}

export interface AssessmentDashboardProfile {
  completed: boolean;
  careerInterest: string;
  gradeLevel: string;
  studyDurationMinutes: number;
  preferredStudyPeriod: 'morning' | 'afternoon' | 'evening' | 'night';
  goalsEvaluation: string | null;
  difficultTopics: Array<{ topicId: string; topicName: string; subject: string }>;
  bestTopics: Array<{ topicId: string; topicName: string; subject: string }>;
}

/**
 * AssessmentService manages student onboarding diagnostic evaluations:
 * 1. Biodata & academic background
 * 2. Topic proficiencies categorized into Best, Good, and Difficult
 * 3. Career goals, personal study duration, and preferred study period
 * 4. Cultural & social context
 * 5. Priming the dashboard & study planner with self-assessed focus topics
 */
export class AssessmentService {
  private readonly db: Db;
  private readonly limiter: RateLimiter;

  constructor(deps: { db: Db; limiter: RateLimiter }) {
    this.db = deps.db;
    this.limiter = deps.limiter;
  }

  /**
   * Submits or updates the student's initial diagnostic assessment form.
   */
  async submit(userId: string, input: AssessmentInput): Promise<AssessmentView> {
    await this.limiter.check(`assessment:submit:${userId}`, 10, 60_000);

    const row = await this.db.first<{
      id: string;
      user_id: string;
      student_name: string;
      age: number | null;
      religion: string | null;
      address: string | null;
      grade_level: string;
      past_results_available: boolean;
      best_subjects_order: string | string[];
      career_interest: string;
      has_personal_timetable: boolean;
      study_duration_minutes: number;
      preferred_study_period: 'morning' | 'afternoon' | 'evening' | 'night';
      family_values: string | null;
      friendship_values: string | null;
      hobbies: string | null;
      talents: string | null;
      home_chores: string | null;
      cultural_books: string | null;
      goals_evaluation: string | null;
      assessment_summary: string | null;
      plan_goal_setting: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `INSERT INTO assessment_submissions (
        user_id, student_name, age, religion, address, grade_level,
        past_results_available, best_subjects_order, career_interest,
        has_personal_timetable, study_duration_minutes, preferred_study_period,
        family_values, friendship_values, hobbies, talents, home_chores,
        cultural_books, goals_evaluation, assessment_summary, plan_goal_setting
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
      RETURNING *`,
      [
        userId,
        input.studentName,
        input.age ?? null,
        input.religion ?? null,
        input.address ?? null,
        input.gradeLevel,
        input.pastResultsAvailable,
        JSON.stringify(input.bestSubjectsOrder),
        input.careerInterest,
        input.hasPersonalTimetable,
        input.studyDurationMinutes,
        input.preferredStudyPeriod,
        input.familyValues ?? null,
        input.friendshipValues ?? null,
        input.hobbies ?? null,
        input.talents ?? null,
        input.homeChores ?? null,
        input.culturalBooks ?? null,
        input.goalsEvaluation ?? null,
        input.assessmentSummary ?? null,
        input.planGoalSetting ?? null,
      ],
    );

    if (!row) throw validation('Failed to save assessment submission.');

    // Save topic ratings
    if (input.topicRatings && input.topicRatings.length > 0) {
      for (const t of input.topicRatings) {
        await this.db.query(
          `INSERT INTO assessment_topic_ratings (
            submission_id, user_id, subject, topic_id, topic_name, rating
          ) VALUES ($1, $2, $3, $4, $5, $6)`,
          [row.id, userId, t.subject, t.topicId, t.topicName, t.rating],
        );
      }
    }

    const parsedSubjects =
      typeof row.best_subjects_order === 'string'
        ? JSON.parse(row.best_subjects_order)
        : row.best_subjects_order;

    return {
      id: row.id,
      userId: row.user_id,
      studentName: row.student_name,
      age: row.age,
      religion: row.religion,
      address: row.address,
      gradeLevel: row.grade_level,
      pastResultsAvailable: row.past_results_available,
      bestSubjectsOrder: parsedSubjects ?? [],
      careerInterest: row.career_interest,
      hasPersonalTimetable: row.has_personal_timetable,
      studyDurationMinutes: row.study_duration_minutes,
      preferredStudyPeriod: row.preferred_study_period,
      familyValues: row.family_values,
      friendshipValues: row.friendship_values,
      hobbies: row.hobbies,
      talents: row.talents,
      homeChores: row.home_chores,
      culturalBooks: row.cultural_books,
      goalsEvaluation: row.goals_evaluation,
      assessmentSummary: row.assessment_summary,
      planGoalSetting: row.plan_goal_setting,
      topicRatings: input.topicRatings ?? [],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /**
   * Retrieves the student's latest assessment form and categorized topic scores.
   */
  async getLatest(userId: string): Promise<AssessmentView | null> {
    const row = await this.db.first<{
      id: string;
      user_id: string;
      student_name: string;
      age: number | null;
      religion: string | null;
      address: string | null;
      grade_level: string;
      past_results_available: boolean;
      best_subjects_order: string | string[];
      career_interest: string;
      has_personal_timetable: boolean;
      study_duration_minutes: number;
      preferred_study_period: 'morning' | 'afternoon' | 'evening' | 'night';
      family_values: string | null;
      friendship_values: string | null;
      hobbies: string | null;
      talents: string | null;
      home_chores: string | null;
      cultural_books: string | null;
      goals_evaluation: string | null;
      assessment_summary: string | null;
      plan_goal_setting: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT * FROM assessment_submissions
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [userId],
    );

    if (!row) return null;

    const topicRows = await this.db.query<{
      subject: string;
      topic_id: string;
      topic_name: string;
      rating: 'best' | 'good' | 'difficult';
    }>(
      `SELECT subject, topic_id, topic_name, rating
       FROM assessment_topic_ratings
       WHERE submission_id = $1
       ORDER BY created_at ASC`,
      [row.id],
    );

    const parsedSubjects =
      typeof row.best_subjects_order === 'string'
        ? JSON.parse(row.best_subjects_order)
        : row.best_subjects_order;

    return {
      id: row.id,
      userId: row.user_id,
      studentName: row.student_name,
      age: row.age,
      religion: row.religion,
      address: row.address,
      gradeLevel: row.grade_level,
      pastResultsAvailable: row.past_results_available,
      bestSubjectsOrder: parsedSubjects ?? [],
      careerInterest: row.career_interest,
      hasPersonalTimetable: row.has_personal_timetable,
      studyDurationMinutes: row.study_duration_minutes,
      preferredStudyPeriod: row.preferred_study_period,
      familyValues: row.family_values,
      friendshipValues: row.friendship_values,
      hobbies: row.hobbies,
      talents: row.talents,
      homeChores: row.home_chores,
      culturalBooks: row.cultural_books,
      goalsEvaluation: row.goals_evaluation,
      assessmentSummary: row.assessment_summary,
      planGoalSetting: row.plan_goal_setting,
      topicRatings: topicRows.map((r) => ({
        subject: r.subject,
        topicId: r.topic_id,
        topicName: r.topic_name,
        rating: r.rating,
      })),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /**
   * Fast startup check returning whether assessment is completed for onboarding checks.
   */
  async getStatus(userId: string): Promise<{
    completed: boolean;
    careerInterest?: string;
    gradeLevel?: string;
    difficultTopicsCount?: number;
  }> {
    const latest = await this.getLatest(userId);
    if (!latest) {
      return { completed: false };
    }
    const difficultCount = latest.topicRatings.filter((t) => t.rating === 'difficult').length;
    return {
      completed: true,
      careerInterest: latest.careerInterest,
      gradeLevel: latest.gradeLevel,
      difficultTopicsCount: difficultCount,
    };
  }

  /**
   * Provides self-assessed difficult topics to prime Today's Focus on the dashboard.
   */
  async getDifficultTopics(
    userId: string,
  ): Promise<Array<{ topicId: string; topicName: string; subject: string }>> {
    const rows = await this.db.query<{
      topic_id: string;
      topic_name: string;
      subject: string;
    }>(
      `SELECT DISTINCT topic_id, topic_name, subject
       FROM assessment_topic_ratings
       WHERE user_id = $1 AND rating = 'difficult'
       ORDER BY topic_name ASC`,
      [userId],
    );
    return rows.map((r) => ({
      topicId: r.topic_id,
      topicName: r.topic_name,
      subject: r.subject,
    }));
  }

  /**
   * Provides the full diagnostic calibration profile for dashboard initialization.
   */
  async getProfileForDashboard(userId: string): Promise<AssessmentDashboardProfile | null> {
    const latest = await this.getLatest(userId);
    if (!latest) return null;

    const difficultTopics = latest.topicRatings
      .filter((t) => t.rating === 'difficult')
      .map((t) => ({ topicId: t.topicId, topicName: t.topicName, subject: t.subject }));

    const bestTopics = latest.topicRatings
      .filter((t) => t.rating === 'best')
      .map((t) => ({ topicId: t.topicId, topicName: t.topicName, subject: t.subject }));

    return {
      completed: true,
      careerInterest: latest.careerInterest,
      gradeLevel: latest.gradeLevel,
      studyDurationMinutes: latest.studyDurationMinutes,
      preferredStudyPeriod: latest.preferredStudyPeriod,
      goalsEvaluation: latest.goalsEvaluation,
      difficultTopics,
      bestTopics,
    };
  }
}
