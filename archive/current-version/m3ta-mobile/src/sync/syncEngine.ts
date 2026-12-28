import { OfflineLocalDb, scheduleLocalCard, type QuizSubmissionResult } from '../storage/localDb.js';
import type {
  CachedFlashcard,
  FlashcardRating,
  OutboxPayload,
  SyncBootstrapPayload,
} from '../types/api.js';

export interface MobileHttpClient {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
}

export interface FlushResult {
  readonly flushed: boolean;
  readonly processedFocusMarks: number;
  readonly processedQuizAttempts: number;
  readonly processedReviews: number;
  readonly syncedAt?: string;
}

/**
 * Bi-directional Offline-First Sync Engine for iOS & Android.
 * Coordinates initial bootstrap hydration, local mutations, outbox persistence,
 * and automatic background flush when connectivity resumes.
 */
export class SyncEngine {
  private readonly db: OfflineLocalDb;
  private readonly http: MobileHttpClient;
  private isOnline: boolean;

  constructor(db: OfflineLocalDb, http: MobileHttpClient, isOnline = true) {
    this.db = db;
    this.http = http;
    this.isOnline = isOnline;
  }

  setConnectivity(online: boolean): void {
    this.isOnline = online;
  }

  async bootstrap(timeZone = 'Africa/Lagos'): Promise<SyncBootstrapPayload> {
    const payload = await this.http.get<SyncBootstrapPayload>(
      `/api/sync/bootstrap?tz=${encodeURIComponent(timeZone)}`,
    );
    this.db.replaceCurriculum(payload.curriculum.availableTopics);
    this.db.replaceFocusTopics(payload.today.focusTopics);
    this.db.setLastSyncedAt(payload.syncedAt);
    return payload;
  }

  async toggleFocusTopic(topicId: string, done: boolean, at: Date = new Date()): Promise<void> {
    this.db.enqueueFocusMark({
      topicId,
      done,
      markedAt: at.toISOString(),
    });
    if (this.isOnline) {
      await this.flushOutbox();
    }
  }

  async submitQuizOfflineFirst(
    localAttemptId: string,
    topicId: string,
    answers: ReadonlyArray<{ readonly questionId: string; readonly chosenIndex: number }>,
    at: Date = new Date(),
  ): Promise<QuizSubmissionResult> {
    const graded = this.db.gradeOfflineQuiz(topicId, answers);
    this.db.enqueueQuizAttempt({
      localAttemptId,
      topicId,
      answers: graded.breakdown.map((b) => ({
        questionId: b.questionId,
        chosenIndex: b.chosenIndex,
        correct: b.correct,
      })),
      scorePercent: graded.scorePercent,
      finishedAt: at.toISOString(),
    });
    if (this.isOnline) {
      await this.flushOutbox();
    }
    return graded;
  }

  async reviewFlashcardOfflineFirst(
    cardId: string,
    rating: FlashcardRating,
    at: Date = new Date(),
  ): Promise<CachedFlashcard | null> {
    const existing = this.db.getFlashcard(cardId);
    if (!existing) return null;
    const updated = scheduleLocalCard(existing, rating, at);
    this.db.upsertFlashcards([updated]);
    this.db.enqueueFlashcardReview({
      cardId,
      rating,
      reviewedAt: at.toISOString(),
    });
    if (this.isOnline) {
      await this.flushOutbox();
    }
    return updated;
  }

  async flushOutbox(): Promise<FlushResult> {
    const pending = this.db.peekOutbox();
    const total =
      pending.focusMarks.length + pending.quizAttempts.length + pending.flashcardReviews.length;

    if (total === 0 || !this.isOnline) {
      return {
        flushed: false,
        processedFocusMarks: 0,
        processedQuizAttempts: 0,
        processedReviews: 0,
      };
    }

    const body: OutboxPayload = {
      focusMarks: pending.focusMarks,
      quizAttempts: pending.quizAttempts,
      flashcardReviews: pending.flashcardReviews,
    };

    const res = await this.http.post<{ ok: boolean; processed: number; syncedAt: string }>(
      '/api/sync/batch',
      body,
    );

    if (res.ok) {
      this.db.clearOutbox();
      this.db.setLastSyncedAt(res.syncedAt);
    }

    return {
      flushed: res.ok,
      processedFocusMarks: pending.focusMarks.length,
      processedQuizAttempts: pending.quizAttempts.length,
      processedReviews: pending.flashcardReviews.length,
      syncedAt: res.syncedAt,
    };
  }
}
