import { z } from 'zod';

/** The AI provider failed, was unreachable, or answered with something unusable. `started` is false when no work can have been billed. */
export class AiError extends Error {
  readonly started: boolean;

  constructor(message: string, started = false) {
    super(message);
    this.name = 'AiError';
    this.started = started;
  }
}

export interface AnthropicClientOptions {
  readonly apiKey: string;
  /** No trailing slash, e.g. https://api.anthropic.com */
  readonly baseUrl: string;
  readonly model: string;
  /** Replaceable for tests. */
  readonly fetch?: typeof fetch;
}

export interface Completion {
  readonly text: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

const reply = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() }).passthrough()),
  usage: z.object({ input_tokens: z.number().int().nonnegative(), output_tokens: z.number().int().nonnegative() }).passthrough(),
});

/** One question in, one answer out (no streaming). For work done on the server, where nobody watches the words arrive. */
export class AnthropicClient {
  private readonly http: typeof fetch;
  private readonly options: AnthropicClientOptions;

  constructor(options: AnthropicClientOptions) {
    this.options = options;
    this.http = options.fetch ?? fetch;
  }

  async complete(input: { system: string; user: string; maxTokens: number; signal: AbortSignal }): Promise<Completion> {
    let response: Response;
    try {
      response = await this.http(`${this.options.baseUrl}/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': this.options.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: this.options.model, max_tokens: input.maxTokens, system: input.system, messages: [{ role: 'user', content: input.user }] }),
        redirect: 'error',
        signal: input.signal,
      });
    } catch (error) {
      if (input.signal.aborted) throw error;
      throw new AiError('could not reach the model API');
    }
    // Never log or return the body of an error: it can echo the request.
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new AiError(`model API answered ${response.status}`);
    }
    let parsed: z.infer<typeof reply>;
    try {
      parsed = reply.parse(await response.json());
    } catch {
      throw new AiError('model API answered with something unexpected', true);
    }
    const text = parsed.content.flatMap((part) => (part.type === 'text' && part.text ? [part.text] : [])).join('');
    return { text, inputTokens: parsed.usage.input_tokens, outputTokens: parsed.usage.output_tokens };
  }
}
