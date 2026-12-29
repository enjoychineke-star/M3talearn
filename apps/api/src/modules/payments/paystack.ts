import { z } from 'zod';

/** What the rest of the module needs from the payment company. Tests use a stand-in. */
export interface PaymentGateway {
  /** Registers a payment and returns the address of the page where it is paid. */
  start(input: { reference: string; email: string; amountKobo: number; returnUrl: string }): Promise<{ url: string }>;
  /** What the payment company says about a reference right now. Null when it does not know it. */
  look(reference: string): Promise<GatewayPayment | null>;
}

export interface GatewayPayment {
  /** `success` is the only word that means paid. */
  readonly status: string;
  readonly reference: string;
  readonly amountKobo: number;
  readonly currency: string;
  readonly channel: string | null;
}

const started = z.object({ status: z.literal(true), data: z.object({ authorization_url: z.string().url(), reference: z.string() }) });
const looked = z.object({
  status: z.literal(true),
  data: z.object({ status: z.string(), reference: z.string(), amount: z.number().int(), currency: z.string(), channel: z.string().nullish() }),
});

/** Paystack's API, from its published specification (github.com/PaystackOSS/openapi). */
export class Paystack implements PaymentGateway {
  constructor(
    private readonly secretKey: string,
    private readonly baseUrl = 'https://api.paystack.co',
    private readonly timeoutMs = 12_000,
  ) {}

  async start(input: { reference: string; email: string; amountKobo: number; returnUrl: string }): Promise<{ url: string }> {
    const { status, body } = await this.call('POST', '/transaction/initialize', {
      email: input.email,
      amount: input.amountKobo,
      currency: 'NGN',
      reference: input.reference,
      callback_url: input.returnUrl,
      channels: ['card', 'bank_transfer', 'ussd', 'bank'],
    });
    const made = started.safeParse(body);
    if (status !== 200 || !made.success || made.data.data.reference !== input.reference) throw new Error(`Paystack did not start the payment (${String(status)})`);
    const url = new URL(made.data.data.authorization_url);
    // The browser is sent here, so it must really be Paystack.
    if (url.protocol !== 'https:' || !(url.hostname === 'paystack.com' || url.hostname.endsWith('.paystack.com'))) throw new Error('Paystack answered with an unexpected address');
    return { url: url.href };
  }

  async look(reference: string): Promise<GatewayPayment | null> {
    const { status, body } = await this.call('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
    if (status === 404 || status === 400) return null;
    const found = looked.safeParse(body);
    if (status !== 200 || !found.success) throw new Error(`Paystack did not answer the check (${String(status)})`);
    const { data } = found.data;
    return { status: data.status, reference: data.reference, amountKobo: data.amount, currency: data.currency, channel: data.channel ?? null };
  }

  private async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    const response = await fetch(this.baseUrl + path, {
      method,
      headers: { Authorization: `Bearer ${this.secretKey}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  }
}
