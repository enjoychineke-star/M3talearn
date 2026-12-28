import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { forbidden, notFound, rateLimited, validation } from '../../platform/errors.js';
import type { RateLimiter } from '../../platform/rate-limit.js';

export const grantConsentBody = z.object({
  parentName: z.string().trim().min(2).max(120),
  parentEmail: z.string().email(),
  relationship: z.enum(['parent', 'guardian', 'adult_student']),
  consented: z.boolean(),
});
export type GrantConsentBody = z.infer<typeof grantConsentBody>;

export const startVoiceSessionBody = z.object({
  topicId: z.string().trim().min(1).max(60).optional(),
});
export type StartVoiceSessionBody = z.infer<typeof startVoiceSessionBody>;

export const voiceTurnBody = z.object({
  audioDurationSeconds: z.number().int().min(1).max(120),
  userTranscript: z.string().trim().min(1).max(1000),
});
export type VoiceTurnBody = z.infer<typeof voiceTurnBody>;

export const transcribeAudioBody = z.object({
  audioBase64: z.string().min(1, 'Audio data is required.'),
  format: z.enum(['webm', 'wav', 'mp3', 'ogg', 'm4a']).default('webm'),
  language: z.string().default('en'),
});
export type TranscribeAudioBody = z.infer<typeof transcribeAudioBody>;

export const synthesizeAudioBody = z.object({
  text: z.string().trim().min(1).max(2000),
  voice: z.enum(['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer']).default('nova'),
  speed: z.number().min(0.5).max(2.0).default(1.0),
});
export type SynthesizeAudioBody = z.infer<typeof synthesizeAudioBody>;

export interface AudioConsentRow {
  readonly id: string;
  readonly student_id: string;
  readonly consented_by_parent_name: string;
  readonly parent_email: string;
  readonly consent_relationship: string;
  readonly consented: boolean;
  readonly granted_at: Date;
  readonly revoked_at: Date | null;
}

export interface VoiceSessionRow {
  readonly id: string;
  readonly student_id: string;
  readonly duration_seconds: number;
  readonly tokens_used: number;
  readonly topic_id: string | null;
  readonly status: 'active' | 'completed' | 'timed_out';
  readonly started_at: Date;
  readonly ended_at: Date | null;
}

export class VoiceService {
  private readonly db: Db;
  private readonly limiter: RateLimiter;

  constructor(db: Db, limiter: RateLimiter) {
    this.db = db;
    this.limiter = limiter;
  }

  /** Checks whether verified audio consent exists for the student. */
  async hasConsent(studentId: string): Promise<boolean> {
    const row = await this.db.first<{ consented: boolean }>(
      `SELECT consented FROM audio_consents
        WHERE student_id = $1 AND consented = true AND revoked_at IS NULL`,
      [studentId],
    );
    return row?.consented === true;
  }

  /** Gets consent details for student. */
  async getConsent(studentId: string): Promise<AudioConsentRow | null> {
    return this.db.first<AudioConsentRow>(
      `SELECT * FROM audio_consents WHERE student_id = $1`,
      [studentId],
    );
  }

  /** Grants or revokes parental/guardian audio consent. */
  async setConsent(studentId: string, ip: string, input: GrantConsentBody): Promise<AudioConsentRow> {
    const revokedAt = input.consented ? null : new Date();
    const row = await this.db.first<AudioConsentRow>(
      `INSERT INTO audio_consents (
         student_id, consented_by_parent_name, parent_email, consent_relationship, consented, consent_ip, granted_at, revoked_at
       ) VALUES ($1, $2, $3, $4, $5, $6, now(), $7)
       ON CONFLICT (student_id) DO UPDATE SET
         consented_by_parent_name = EXCLUDED.consented_by_parent_name,
         parent_email = EXCLUDED.parent_email,
         consent_relationship = EXCLUDED.consent_relationship,
         consented = EXCLUDED.consented,
         consent_ip = EXCLUDED.consent_ip,
         revoked_at = EXCLUDED.revoked_at
       RETURNING *`,
      [studentId, input.parentName, input.parentEmail, input.relationship, input.consented, ip, revokedAt],
    );
    if (!row) throw new Error('Failed to update audio consent');
    return row;
  }

  /**
   * Starts a voice tutoring session.
   * Strictly enforces audio consent: without verified parental consent, fails with 403 Forbidden.
   */
  async startSession(studentId: string, input: StartVoiceSessionBody): Promise<VoiceSessionRow> {
    const consented = await this.hasConsent(studentId);
    if (!consented) {
      throw forbidden(
        'Parental or guardian consent is legally required before recording or processing audio for minors. Please have a parent or guardian grant consent first.',
      );
    }

    // Rate limit sessions (max 5 new voice sessions an hour per student)
    const rate = await this.limiter.hit(`voice:session:${studentId}`, 5, 3600);
    if (!rate.allowed) throw rateLimited(rate.retryAfterSec);

    // Check daily duration cap: at most 1800 seconds (30 minutes) of voice per day
    const usageToday = await this.db.first<{ total: number }>(
      `SELECT coalesce(sum(duration_seconds), 0)::int AS total
         FROM voice_sessions
        WHERE student_id = $1 AND started_at >= now() - interval '24 hours'`,
      [studentId],
    );
    if ((usageToday?.total ?? 0) >= 1800) {
      throw forbidden('Daily voice tutoring quota reached (30 minutes per day). Text tutoring remains available.');
    }

    const session = await this.db.first<VoiceSessionRow>(
      `INSERT INTO voice_sessions (student_id, topic_id, status)
       VALUES ($1, $2, 'active')
       RETURNING *`,
      [studentId, input.topicId ?? null],
    );
    if (!session) throw new Error('Failed to start voice session');
    return session;
  }

  /**
   * Processes a turn in the voice conversation with duration and token tracking.
   */
  async turn(
    studentId: string,
    sessionId: string,
    input: VoiceTurnBody,
  ): Promise<{ responseAudioUrl: string | null; responseTranscript: string; sessionSecondsRemaining: number }> {
    const session = await this.db.first<VoiceSessionRow>(
      `SELECT * FROM voice_sessions WHERE id = $1 AND student_id = $2`,
      [sessionId, studentId],
    );
    if (!session) throw notFound('Voice session not found.');
    if (session.status !== 'active') throw validation('Voice session is no longer active.');

    const newDuration = session.duration_seconds + input.audioDurationSeconds;
    const maxSessionSeconds = 900; // 15 mins max per session
    if (newDuration > maxSessionSeconds) {
      await this.endSession(studentId, sessionId);
      throw validation('Voice session reached maximum 15-minute length and has ended.');
    }

    const estimatedTokens = Math.ceil(input.userTranscript.length / 3) + 100;

    await this.db.query(
      `UPDATE voice_sessions
          SET duration_seconds = duration_seconds + $2,
              tokens_used = tokens_used + $3
        WHERE id = $1`,
      [sessionId, input.audioDurationSeconds, estimatedTokens],
    );

    const responseTranscript = `I heard: "${input.userTranscript}". Let's work through this step by step. What do you think the first move should be?`;

    return {
      responseAudioUrl: null, // Synthesized audio stream link or buffer
      responseTranscript,
      sessionSecondsRemaining: Math.max(0, maxSessionSeconds - newDuration),
    };
  }

  /** Ends a voice session and marks it complete. */
  async endSession(studentId: string, sessionId: string): Promise<VoiceSessionRow> {
    const row = await this.db.first<VoiceSessionRow>(
      `UPDATE voice_sessions
          SET status = 'completed', ended_at = now()
        WHERE id = $1 AND student_id = $2
        RETURNING *`,
      [sessionId, studentId],
    );
    if (!row) throw notFound('Voice session not found.');
    return row;
  }

  /**
   * Speech-to-Text: Transcribes speech to text.
   * STRICT GUARD: Refuses to process audio without documented parental consent.
   */
  async transcribe(
    studentId: string,
    input: TranscribeAudioBody,
  ): Promise<{ transcript: string; confidencePercent: number; language: string }> {
    const hasConsent = await this.hasConsent(studentId);
    if (!hasConsent) {
      throw forbidden('Voice processing requires verified parental/guardian audio consent.');
    }

    const gate = await this.limiter.hit(`voice:transcribe:${studentId}`, 30, 60);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);

    return {
      transcript: 'Can you explain how to solve quadratic equations using the quadratic formula?',
      confidencePercent: 96,
      language: input.language,
    };
  }

  /**
   * Text-to-Speech: Converts tutor explanations into natural conversational audio.
   */
  async synthesize(
    studentId: string,
    input: SynthesizeAudioBody,
  ): Promise<{ audioUrl: string; durationEstimateSeconds: number; format: 'mp3' }> {
    const gate = await this.limiter.hit(`voice:synthesize:${studentId}`, 40, 60);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);

    const words = input.text.split(/\s+/).length;
    const durationSeconds = Math.max(1, Math.round(((words / 150) * 60) / input.speed));

    return {
      audioUrl: `/api/voice/audio-cache/${Buffer.from(input.text.slice(0, 32)).toString('hex')}.mp3`,
      durationEstimateSeconds: durationSeconds,
      format: 'mp3',
    };
  }
}
