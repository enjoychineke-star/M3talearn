import { ApiError, readError } from './api';
import type { Photo } from './photo';

/** The tutor's answer arrives as one JSON object per line. The words come from an AI model, so every line is checked before use. */
export type Block =
  | { type: 'text'; text: string }
  | { type: 'math'; tex: string; alt?: string }
  | { type: 'steps'; title: string; items: string[] }
  | { type: 'callout'; label: string; text: string };

export const APPROACH_KINDS = ['standard', 'angle', 'worked', 'recipe', 'eli5', 'diagnose', 'practice', 'symbols', 'idea', 'info'] as const;
export type ApproachKind = (typeof APPROACH_KINDS)[number];
export interface Approach { kind: ApproachKind; label: string }
export interface FollowUp { label: string; prompt: string }
export interface MistakeRef { quizId: string; position: number }

export type TutorEvent = { type: 'start'; approach: Approach } | { type: 'block'; block: Block } | { type: 'followups'; items: FollowUp[] } | { type: 'done'; answer: string | null };

export interface UserMessage { id: string; role: 'user'; text: string; mistake?: MistakeRef;
  /** The photo sent with it, or null when there was one but it is gone: photos are not kept when the page is reloaded. */
  photo?: Photo | null }
export interface TutorMessage { id: string; role: 'tutor'; approach: Approach | null; blocks: Block[]; followUps: FollowUp[]; state: 'streaming' | 'done' | 'stopped' | 'error'; errorMessage: string;
  /** Names the saved answer on the server, so it can be reported. */
  answer?: string }
export type ChatMessage = UserMessage | TutorMessage;

export const MAX_MESSAGE = 2000;
const MAX_STORED = 60;
const MAX_BUFFER = 256 * 1024;
const FIRST_BYTE_MS = 30_000;
/** A photo has to travel over the student's connection first, and takes longer to work out. */
const FIRST_BYTE_PHOTO_MS = 100_000;
const IDLE_MS = 30_000;

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new TypeError('not an object');
  return v as Rec;
};
const str = (v: unknown, max: number): string => {
  if (typeof v !== 'string' || v.trim().length === 0 || v.length > max) throw new TypeError('bad text');
  return v;
};
const list = (v: unknown, max: number): unknown[] => {
  if (!Array.isArray(v) || v.length > max) throw new TypeError('bad list');
  return v;
};

function parseBlock(raw: unknown): Block {
  const r = rec(raw);
  switch (r['type']) {
    case 'text':
      return { type: 'text', text: str(r['text'], 4000) };
    case 'math': {
      const alt = r['alt'];
      return { type: 'math', tex: str(r['tex'], 600), ...(typeof alt === 'string' && alt.trim() ? { alt: alt.slice(0, 300) } : {}) };
    }
    case 'steps': {
      const items = list(r['items'], 12).map((item) => str(item, 1000));
      if (items.length === 0) throw new TypeError('no steps');
      return { type: 'steps', title: typeof r['title'] === 'string' ? r['title'].slice(0, 80) : '', items };
    }
    case 'callout':
      return { type: 'callout', label: str(r['label'], 60), text: str(r['text'], 2000) };
    default:
      throw new TypeError('unknown block');
  }
}

function parseApproach(raw: unknown): Approach {
  const r = rec(raw);
  return { kind: APPROACH_KINDS.find((k) => k === r['kind']) ?? 'standard', label: str(r['label'], 60) };
}

const parseAnswerId = (raw: unknown): string | null => (typeof raw === 'string' && /^\d{1,18}$/.test(raw) ? raw : null);

const parseFollowUps = (raw: unknown): FollowUp[] =>
  list(raw, 6).map((item) => {
    const r = rec(item);
    return { label: str(r['label'], 80), prompt: str(r['prompt'], MAX_MESSAGE) };
  });

const ERRORS: Readonly<Record<string, string>> = {
  network: "I couldn't reach the tutor. Check your connection and try again.",
  server: 'Something went wrong on our side. Try again in a moment.',
  rate: "You're sending messages quickly. Wait a few seconds and try again.",
  quota: 'The tutor has reached its limit for today. It starts again at midnight UTC.',
};
const failure = (code: string): ApiError => new ApiError(code, ERRORS[code] ?? ERRORS['server'] ?? '');

export function parseEvent(raw: unknown): TutorEvent {
  const r = rec(raw);
  switch (r['type']) {
    case 'start':
      return { type: 'start', approach: parseApproach(r['approach']) };
    case 'block':
      return { type: 'block', block: parseBlock(r['block']) };
    case 'followups':
      return { type: 'followups', items: parseFollowUps(r['items']) };
    case 'done':
      return { type: 'done', answer: parseAnswerId(r['answer']) };
    case 'error':
      throw failure(typeof r['code'] === 'string' ? r['code'] : 'server');
    default:
      throw new TypeError('unknown event');
  }
}

/** Asks one question and reports each part of the answer as it arrives. Returns quietly when `stop` is aborted. */
export async function askTutor(input: { conversationId: string; message: string; mistake?: MistakeRef; photo?: Photo }, stop: AbortSignal, onEvent: (event: TutorEvent) => void): Promise<void> {
  const ctl = new AbortController();
  let timer = 0;
  const arm = (ms: number) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => ctl.abort(), ms);
  };
  const forward = () => ctl.abort();
  stop.addEventListener('abort', forward, { once: true });
  let finished = false;
  const line = (text: string) => {
    if (!text.trim()) return;
    let event: TutorEvent;
    try {
      event = parseEvent(JSON.parse(text));
    } catch (error) {
      throw error instanceof ApiError ? error : failure('server'); // the answer arrived, but it makes no sense
    }
    if (event.type === 'done') finished = true;
    onEvent(event);
  };
  try {
    arm(input.photo ? FIRST_BYTE_PHOTO_MS : FIRST_BYTE_MS);
    const response = await fetch('/api/tutor/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
      body: JSON.stringify(input),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: ctl.signal,
    });
    if (!response.ok || !response.body) {
      const error = await readError(response);
      if (response.status === 429) throw failure(error.code === 'quota_exceeded' ? 'quota' : 'rate');
      throw error;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      arm(IDLE_MS);
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > MAX_BUFFER) throw failure('server');
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      lines.forEach(line);
    }
    line(buffer + decoder.decode());
    if (!finished) throw failure('server');
  } catch (error) {
    if (stop.aborted) return;
    if (error instanceof ApiError) throw error;
    throw failure('network'); // dropped, or silent for too long
  } finally {
    window.clearTimeout(timer);
    stop.removeEventListener('abort', forward);
    ctl.abort(); // closes the connection if we gave up early
  }
}

/** What this tab remembers, checked again on the way in. Anything odd starts a new chat. */
export function parseStored(raw: string | null, userId: string): { conversationId: string; messages: ChatMessage[] } | null {
  try {
    const r = rec(JSON.parse(raw ?? 'null'));
    if (r['v'] !== 1 || r['user'] !== userId || !/^[0-9a-f]{32}$/.test(String(r['conversationId']))) return null;
    const messages = list(r['messages'], MAX_STORED).map((item): ChatMessage => {
      const m = rec(item);
      const id = str(m['id'], 64);
      if (m['role'] === 'user') return { id, role: 'user', text: str(m['text'], MAX_MESSAGE), ...(m['photo'] === null ? { photo: null } : {}) };
      const state = m['state'] === 'error' || m['state'] === 'done' ? m['state'] : 'stopped';
      const answer = parseAnswerId(m['answer']);
      return { id, role: 'tutor', ...(answer ? { answer } : {}), approach: m['approach'] ? parseApproach(m['approach']) : null, blocks: list(m['blocks'], 40).map(parseBlock), followUps: parseFollowUps(m['followUps'] ?? []), state, errorMessage: typeof m['errorMessage'] === 'string' ? m['errorMessage'].slice(0, 300) : '' };
    });
    return { conversationId: String(r['conversationId']), messages };
  } catch {
    return null;
  }
}
export const toStored = (userId: string, conversationId: string, messages: readonly ChatMessage[]): string =>
  JSON.stringify({ v: 1, user: userId, conversationId, messages: messages.slice(-MAX_STORED).map((m) => (m.role === 'user' && m.photo ? { ...m, photo: null } : m)) });

const hex = (bytes: number): string => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
export const newConversation = (): string => hex(16);
export const newId = (): string => hex(8);

/** `<quiz id>:<question number>` from the quiz page's link, or null for anything else. */
export function parseMistake(raw: string | null): MistakeRef | null {
  const m = /^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}):([1-9]\d?)$/i.exec(raw ?? '');
  return m?.[1] && m[2] ? { quizId: m[1].toLowerCase(), position: Number(m[2]) } : null;
}

/** A topic from the address bar is only ever sent as an ordinary message, cut down to plain words. */
export function topicQuestion(raw: string | null): string | null {
  const topic = (raw ?? '').replace(/[^\p{L}\p{N} '&,./()-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return topic ? `Explain ${topic}` : null;
}
