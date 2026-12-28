import type {
  CachedFlashcard,
  CachedNote,
  CurriculumTopic,
  FlashcardRating,
  FocusTopicItem,
  OfflineQuestion,
  OutboxFlashcardReview,
  OutboxFocusMark,
  OutboxQuizAttempt,
} from '../types/api.js';

export const LOCAL_SQLITE_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS cached_curriculum (id TEXT PRIMARY KEY, name TEXT NOT NULL, subject TEXT NOT NULL, level TEXT);`,
  `CREATE TABLE IF NOT EXISTS cached_quizzes (id TEXT PRIMARY KEY, topic_id TEXT NOT NULL, prompt TEXT NOT NULL, options_json TEXT NOT NULL, correct_index INTEGER NOT NULL, explanation TEXT NOT NULL, difficulty INTEGER NOT NULL);`,
  `CREATE TABLE IF NOT EXISTS cached_flashcards (id TEXT PRIMARY KEY, deck_id TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL, ease REAL NOT NULL, interval_days INTEGER NOT NULL, repetitions INTEGER NOT NULL, due_at TEXT NOT NULL);`,
  `CREATE TABLE IF NOT EXISTS cached_notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, updated_at TEXT NOT NULL);`,
  `CREATE TABLE IF NOT EXISTS offline_outbox (id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload_json TEXT NOT NULL, created_at TEXT NOT NULL);`,
] as const;

export interface QuizSubmissionResult {
  readonly topicId: string;
  readonly correctCount: number;
  readonly totalCount: number;
  readonly scorePercent: number;
  readonly breakdown: ReadonlyArray<{
    readonly questionId: string;
    readonly chosenIndex: number;
    readonly correctIndex: number;
    readonly correct: boolean;
    readonly explanation: string;
  }>;
}

/**
 * Pure client-side SM-2 spaced repetition step for offline flashcard review.
 */
export function scheduleLocalCard(
  card: CachedFlashcard,
  rating: FlashcardRating,
  now: Date = new Date(),
): CachedFlashcard {
  const qualityMap: Record<FlashcardRating, number> = { again: 1, hard: 3, good: 4, easy: 5 };
  const q = qualityMap[rating];

  let ease = card.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  ease = Math.max(1.3, Math.min(2.8, Math.round(ease * 100) / 100));

  let repetitions = card.repetitions;
  let intervalDays = card.intervalDays;

  if (q < 3) {
    repetitions = 0;
    intervalDays = 0;
  } else {
    repetitions += 1;
    if (repetitions === 1) intervalDays = 1;
    else if (repetitions === 2) intervalDays = 6;
    else intervalDays = Math.max(1, Math.round(intervalDays * ease));
    if (rating === 'hard') intervalDays = Math.max(1, Math.round(intervalDays * 0.7));
    if (rating === 'easy') intervalDays = Math.max(2, Math.round(intervalDays * 1.3));
  }

  const nextDueMs =
    rating === 'again'
      ? now.getTime() + 10 * 60_000
      : now.getTime() + intervalDays * 86_400_000;

  return {
    ...card,
    ease,
    repetitions,
    intervalDays,
    dueAt: new Date(nextDueMs).toISOString(),
  };
}

/**
 * Local Offline Store mirroring the SQLite schema (used directly in unit tests and as the runtime repository backing expo-sqlite).
 */
export class OfflineLocalDb {
  private readonly curriculum = new Map<string, CurriculumTopic>();
  private readonly questions = new Map<string, OfflineQuestion>();
  private readonly flashcards = new Map<string, CachedFlashcard>();
  private readonly notes = new Map<string, CachedNote>();
  private readonly focusTopics = new Map<string, FocusTopicItem>();
  private readonly focusMarksOutbox = new Map<string, OutboxFocusMark>();
  private readonly quizAttemptsOutbox: OutboxQuizAttempt[] = [];
  private readonly flashcardReviewsOutbox: OutboxFlashcardReview[] = [];
  private lastSyncedAt: string | null = null;

  getSchemaStatements(): readonly string[] {
    return LOCAL_SQLITE_SCHEMA;
  }

  setLastSyncedAt(iso: string): void {
    this.lastSyncedAt = iso;
  }

  getLastSyncedAt(): string | null {
    return this.lastSyncedAt;
  }

  replaceCurriculum(topics: readonly CurriculumTopic[]): void {
    this.curriculum.clear();
    for (const t of topics) this.curriculum.set(t.id, t);
  }

  listCurriculum(): CurriculumTopic[] {
    return [...this.curriculum.values()];
  }

  replaceFocusTopics(items: readonly FocusTopicItem[]): void {
    this.focusTopics.clear();
    for (const f of items) this.focusTopics.set(f.id, f);
  }

  listFocusTopics(): FocusTopicItem[] {
    return [...this.focusTopics.values()];
  }

  upsertQuestions(items: readonly OfflineQuestion[]): void {
    for (const q of items) this.questions.set(q.id, q);
  }

  getQuestionsForTopic(topicId: string): OfflineQuestion[] {
    return [...this.questions.values()].filter((q) => q.topicId === topicId);
  }

  upsertFlashcards(cards: readonly CachedFlashcard[]): void {
    for (const c of cards) this.flashcards.set(c.id, c);
  }

  listDueFlashcards(now: Date = new Date()): CachedFlashcard[] {
    const nowMs = now.getTime();
    return [...this.flashcards.values()].filter((c) => Date.parse(c.dueAt) <= nowMs);
  }

  getFlashcard(id: string): CachedFlashcard | undefined {
    return this.flashcards.get(id);
  }

  upsertNote(note: CachedNote): void {
    const existing = this.notes.get(note.id);
    // Last-Write-Wins (LWW) conflict resolution on ISO timestamp
    if (existing && Date.parse(existing.updatedAt) > Date.parse(note.updatedAt)) {
      return;
    }
    this.notes.set(note.id, note);
  }

  listNotes(): CachedNote[] {
    return [...this.notes.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  gradeOfflineQuiz(
    topicId: string,
    answers: ReadonlyArray<{ readonly questionId: string; readonly chosenIndex: number }>,
  ): QuizSubmissionResult {
    const breakdown = answers.map((a) => {
      const q = this.questions.get(a.questionId);
      const correctIndex = q?.correctIndex ?? -1;
      const correct = q !== undefined && a.chosenIndex === q.correctIndex;
      return {
        questionId: a.questionId,
        chosenIndex: a.chosenIndex,
        correctIndex,
        correct,
        explanation: q?.explanation ?? '',
      };
    });
    const correctCount = breakdown.filter((b) => b.correct).length;
    const totalCount = breakdown.length;
    const scorePercent = totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;
    return { topicId, correctCount, totalCount, scorePercent, breakdown };
  }

  /** Queues focus mark with Last-Write-Wins deduplication by topicId. */
  enqueueFocusMark(mark: OutboxFocusMark): void {
    const prev = this.focusMarksOutbox.get(mark.topicId);
    if (!prev || Date.parse(mark.markedAt) >= Date.parse(prev.markedAt)) {
      this.focusMarksOutbox.set(mark.topicId, mark);
    }
    const existingFocus = this.focusTopics.get(mark.topicId);
    if (existingFocus) {
      this.focusTopics.set(mark.topicId, { ...existingFocus, done: mark.done });
    }
  }

  enqueueQuizAttempt(attempt: OutboxQuizAttempt): void {
    this.quizAttemptsOutbox.push(attempt);
  }

  enqueueFlashcardReview(review: OutboxFlashcardReview): void {
    this.flashcardReviewsOutbox.push(review);
  }

  peekOutbox(): {
    focusMarks: OutboxFocusMark[];
    quizAttempts: OutboxQuizAttempt[];
    flashcardReviews: OutboxFlashcardReview[];
  } {
    return {
      focusMarks: [...this.focusMarksOutbox.values()],
      quizAttempts: [...this.quizAttemptsOutbox],
      flashcardReviews: [...this.flashcardReviewsOutbox],
    };
  }

  clearOutbox(): void {
    this.focusMarksOutbox.clear();
    this.quizAttemptsOutbox.length = 0;
    this.flashcardReviewsOutbox.length = 0;
  }

  pendingOutboxCount(): number {
    return (
      this.focusMarksOutbox.size +
      this.quizAttemptsOutbox.length +
      this.flashcardReviewsOutbox.length
    );
  }
}
