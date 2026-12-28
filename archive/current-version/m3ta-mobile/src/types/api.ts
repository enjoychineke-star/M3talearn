export type PlatformOS = 'android' | 'ios';

export interface FocusTopicItem {
  readonly id: string;
  readonly name: string;
  readonly subject: string;
  readonly done: boolean;
}

export interface CurriculumTopic {
  readonly id: string;
  readonly name: string;
  readonly subject: string;
  readonly level?: string;
}

export interface OfflineQuestion {
  readonly id: string;
  readonly topicId: string;
  readonly prompt: string;
  readonly options: readonly string[];
  readonly correctIndex: number;
  readonly explanation: string;
  readonly difficulty: number;
}

export interface CachedFlashcard {
  readonly id: string;
  readonly deckId: string;
  readonly front: string;
  readonly back: string;
  readonly ease: number;
  readonly intervalDays: number;
  readonly repetitions: number;
  readonly dueAt: string;
}

export interface CachedNote {
  readonly id: string;
  readonly title: string;
  readonly subject: string;
  readonly body: string;
  readonly updatedAt: string;
}

export type FlashcardRating = 'again' | 'hard' | 'good' | 'easy';

export interface OutboxFocusMark {
  readonly topicId: string;
  readonly done: boolean;
  readonly markedAt: string;
}

export interface OutboxQuizAttempt {
  readonly localAttemptId: string;
  readonly topicId: string;
  readonly answers: ReadonlyArray<{ readonly questionId: string; readonly chosenIndex: number; readonly correct: boolean }>;
  readonly scorePercent: number;
  readonly finishedAt: string;
}

export interface OutboxFlashcardReview {
  readonly cardId: string;
  readonly rating: FlashcardRating;
  readonly reviewedAt: string;
}

export interface OutboxPayload {
  readonly focusMarks: readonly OutboxFocusMark[];
  readonly quizAttempts?: readonly OutboxQuizAttempt[];
  readonly flashcardReviews?: readonly OutboxFlashcardReview[];
}

export interface SyncBootstrapPayload {
  readonly version: string;
  readonly syncedAt: string;
  readonly student: {
    readonly id: string;
    readonly name: string;
    readonly gradeLevel: string;
    readonly careerInterest: string;
  };
  readonly today: {
    readonly date: string;
    readonly studyWindow: 'morning' | 'afternoon' | 'evening';
    readonly targetMinutes: number;
    readonly focusTopics: readonly FocusTopicItem[];
  };
  readonly curriculum: {
    readonly availableTopics: readonly CurriculumTopic[];
  };
  readonly recentPerformance: {
    readonly streakDays: number;
    readonly confidencePercent: number;
    readonly predictedGpa: number;
  };
}

export interface WidgetSummaryPayload {
  readonly streak: {
    readonly days: number;
    readonly protected: boolean;
  };
  readonly todayStudy: {
    readonly minutes: number;
    readonly targetMinutes: number;
  };
  readonly predictedGpa: {
    readonly value: number;
    readonly scale: number;
  };
  readonly confidencePercent: number;
  readonly focusTopics: readonly FocusTopicItem[];
  readonly preferredStudyWindow: string;
  readonly updatedAt: string;
}

export interface PushTokenRegistration {
  readonly deviceToken: string;
  readonly platform: PlatformOS;
  readonly deviceName: string;
  readonly appVersion: string;
}
