import { z } from 'zod';
import type { Level } from '../../platform/levels.js';
import type { Photo } from './photo.js';

/** The topics with lessons written by hand. Every other topic is taught from the curriculum notes (see library.ts). */
export const TOPIC_IDS = ['chain-rule', 'integration', 'differential-equations', 'matrices'] as const;
export type WrittenTopic = (typeof TOPIC_IDS)[number];
/** A written topic, or a curriculum id such as `biology.ss1.cell-structure-and-function`. */
export type TopicId = string;

/** Ways of explaining one topic that have written lessons. */
export const LESSON_KINDS = ['standard', 'angle', 'worked', 'recipe', 'eli5', 'symbols', 'idea'] as const;
export type LessonKind = (typeof LESSON_KINDS)[number];

/** Every approach the student interface can show a label for. */
export const APPROACH_KINDS = [...LESSON_KINDS, 'diagnose', 'practice', 'info'] as const;
export type ApproachKind = (typeof APPROACH_KINDS)[number];

/** Size limits match what the student interface accepts. Anything bigger would be rejected there anyway. */
export const LIMITS = {
  message: 2000,
  text: 4000,
  tex: 600,
  alt: 300,
  stepsTitle: 80,
  stepItems: 12,
  stepItem: 1000,
  calloutLabel: 60,
  calloutText: 2000,
  approachLabel: 60,
  followUps: 6,
  followUpLabel: 80,
} as const;

export const blockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string().min(1).max(LIMITS.text) }),
  z.object({ type: z.literal('math'), tex: z.string().min(1).max(LIMITS.tex), alt: z.string().min(1).max(LIMITS.alt).optional() }),
  z.object({
    type: z.literal('steps'),
    title: z.string().max(LIMITS.stepsTitle),
    items: z.array(z.string().min(1).max(LIMITS.stepItem)).min(1).max(LIMITS.stepItems),
  }),
  z.object({ type: z.literal('callout'), label: z.string().min(1).max(LIMITS.calloutLabel), text: z.string().min(1).max(LIMITS.calloutText) }),
]);
export type Block = z.infer<typeof blockSchema>;

export const followUpSchema = z.object({ label: z.string().min(1).max(LIMITS.followUpLabel), prompt: z.string().min(1).max(LIMITS.message) });
export type FollowUp = z.infer<typeof followUpSchema>;

export const approachSchema = z.object({ kind: z.enum(APPROACH_KINDS), label: z.string().min(1).max(LIMITS.approachLabel) });
export type Approach = z.infer<typeof approachSchema>;

export interface Lesson {
  readonly kind: LessonKind;
  readonly label: string;
  readonly blocks: readonly Block[];
  readonly followUps: readonly FollowUp[];
}

/** What a model may say. The service checks every event against this, whatever model produced it. */
export const modelEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), approach: approachSchema }),
  z.object({ type: z.literal('block'), block: blockSchema }),
  z.object({ type: z.literal('followups'), items: z.array(followUpSchema).max(LIMITS.followUps) }),
]);
export type ContentEvent = z.infer<typeof modelEventSchema>;

/** What a model may report besides content: what it spent, and (for the built-in tutor) what it taught. */
export type ModelEvent =
  | ContentEvent
  | { readonly type: 'usage'; readonly inputTokens: number; readonly outputTokens: number }
  | { readonly type: 'meta'; readonly topic: TopicId | null; readonly kind: ApproachKind };

/** What the student interface receives, one JSON object per line. */
export type WireEvent = ContentEvent | { readonly type: 'done'; /** Names the saved answer, so the student can report it. */ readonly answer: string } | { readonly type: 'error'; readonly code: 'server' | 'rate' | 'unauthorized' };

export interface HistoryEntry {
  readonly role: 'student' | 'tutor';
  readonly text: string;
  /** For tutor messages: the approach used and the topic taught, as the model reported them. */
  readonly kind: ApproachKind | null;
  readonly topic: TopicId | null;
}

/** A quiz question the student got wrong, loaded by the server from their own answers (never taken from the browser). */
export interface MistakeContext {
  /** The curriculum topic of the question, when it is known. */
  readonly topicId?: string;
  readonly topic: string;
  readonly prompt: string;
  readonly yourAnswer: string;
  readonly correctAnswer: string;
  /** The explanation that was written with the question. */
  readonly explanation: string;
}

export interface ModelRequest {
  /** Earlier messages of this conversation, oldest first. Does not include `message`. */
  readonly history: readonly HistoryEntry[];
  /** The student's new message, already trimmed and length-checked. */
  readonly message: string;
  readonly maxOutputTokens: number;
  /** Present when the student asked about a question they got wrong. */
  readonly mistake?: MistakeContext;
  /** A photo sent with this message, usually of a question or of the student's own working. */
  readonly photo?: Photo;
  /** The student's class, so the answer fits it. */
  readonly level?: Level;
  /** The syllabus notes that fit the question best, so an AI answer matches what the student is taught. */
  readonly syllabus?: string;
}

/**
 * The seam where the tutor can be swapped or moved to its own service. A model turns a request into a stream of
 * events and must stop promptly when `signal` aborts. It owns no state and touches no database.
 */
export interface TutorModel {
  readonly name: string;
  /** True when answers cost money. Only metered models count against the token budgets. */
  readonly metered: boolean;
  /** True when the model can look at photos. */
  readonly seesPhotos: boolean;
  /** A rough upper bound of the input tokens a request will use, for reserving budget before the call. */
  estimateInputTokens(request: ModelRequest): number;
  reply(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent>;
}

/**
 * The model is working, but would not answer this one request: the photo cannot be opened, or it declined. This says
 * nothing about the model's health, so one student's bad photo must not count toward the circuit breaker.
 */
export class RequestRefused extends Error {
  constructor(readonly reason: 'photo' | 'declined') {
    super(reason === 'photo' ? 'the model could not open the photo' : 'the model declined to answer');
    this.name = 'RequestRefused';
  }
}

/** The model failed in a way worth counting toward the circuit breaker (as opposed to the student stopping). */
export class ModelError extends Error {
  constructor(message: string, readonly cause_?: unknown) {
    super(message);
    this.name = 'ModelError';
  }
}
