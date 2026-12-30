import { AnthropicClient, AiError } from '../../platform/ai/anthropic.js';
import { estimateTokens } from '../../platform/ai/tokens.js';
import { z } from 'zod';

export interface WriteRequest {
  readonly subject: string;
  readonly level: string;
  readonly topic: string;
  /** 1 easy, 2 medium, 3 hard, or 'mixed' to let the writer spread them. */
  readonly difficulty: 1 | 2 | 3 | 'mixed';
  readonly count: number;
  readonly maxOutputTokens: number;
}

export interface WriteResult {
  /** The questions as the writer produced them: untrusted, and checked by the service before anything is stored. */
  readonly questions: readonly unknown[];
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/**
 * The seam for whatever writes draft questions. It owns no state and touches no database, so it can move to its own
 * service. Everything it returns is treated as untrusted.
 */
export interface QuestionWriter {
  readonly name: string;
  /** True when writing costs money, so the daily token budgets apply. */
  readonly metered: boolean;
  estimateInputTokens(request: WriteRequest): number;
  write(request: WriteRequest, signal: AbortSignal): Promise<WriteResult>;
}

/** Used when no AI provider is configured: teachers can still write their own questions. */
export class UnavailableWriter implements QuestionWriter {
  readonly name = 'none';
  readonly metered = false;
  estimateInputTokens(): number {
    return 0;
  }
  write(): Promise<WriteResult> {
    return Promise.reject(new AiError('no AI provider is configured'));
  }
}

const SYSTEM_PROMPT = `You write multiple-choice questions for secondary-school students in Nigeria (JSS 1 to SS 3), in the style of WAEC and NECO exams.

Reply with JSON only, no other text and no code fences:
{"questions":[{"difficulty":1,"prompt":"...","options":["<the correct answer>","<wrong>","<wrong>","<wrong>"],"explanation":"...","numeric":null}]}

Rules:
- Each question has exactly 4 options and the CORRECT answer is ALWAYS FIRST. The wrong answers must be plausible slips a student really makes (a sign error, a forgotten step, a mixed-up rule). Never use "all of the above" or "none of the above".
- One unambiguous correct answer. Test the stated topic at the stated level. Do not rely on a diagram or a text the student cannot see.
- Write maths and science notation as LaTeX between single dollar signs, for example $x^{2}$ and $\\frac{1}{2}$. Escape every backslash inside JSON strings.
- difficulty is 1 (easy recall), 2 (one or two steps) or 3 (several steps or a trap).
- explanation: the working, step by step, in under 120 words.
- If the correct answer is a number you can compute with + - * / ^, sqrt() and brackets from numbers in the question, set "numeric" to {"expression":"<the calculation, written with * for multiplication>","decimalPlaces":<decimals the correct option is written with>}, and write every option as a number (a unit after it is fine). Otherwise set "numeric" to null.
- Use Nigerian context (naira, local places and names) where it fits naturally. Be accurate: a wrong answer in an exam question is harmful.`;

const output = z.object({ questions: z.array(z.unknown()).max(20) });

const describe = (r: WriteRequest): string => {
  const wanted = r.difficulty === 'mixed' ? 'a mix of difficulties 1, 2 and 3' : `difficulty ${String(r.difficulty)}`;
  return `Subject: ${r.subject}\nLevel: ${r.level}\nTopic: ${r.topic}\nWrite ${String(r.count)} questions, ${wanted}.`;
};

/** Writes draft questions with the Claude API. */
export class AnthropicQuestionWriter implements QuestionWriter {
  readonly name = 'anthropic';
  readonly metered = true;

  constructor(private readonly client: AnthropicClient) {}

  estimateInputTokens(request: WriteRequest): number {
    return estimateTokens(SYSTEM_PROMPT.length + describe(request).length) + 50;
  }

  async write(request: WriteRequest, signal: AbortSignal): Promise<WriteResult> {
    const done = await this.client.complete({ system: SYSTEM_PROMPT, user: describe(request), maxTokens: request.maxOutputTokens, effort: 'medium', signal });
    const json = done.text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    let parsed: z.infer<typeof output>;
    try {
      parsed = output.parse(JSON.parse(json));
    } catch {
      throw new AiError('the model did not answer in the agreed format', true);
    }
    return { questions: parsed.questions, inputTokens: done.inputTokens, outputTokens: done.outputTokens };
  }
}
