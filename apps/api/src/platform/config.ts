import { z } from 'zod';

const bool = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  APP_SECRET: z.string().min(32, 'APP_SECRET must be at least 32 characters'),
  ALLOWED_ORIGINS: z.string().default('http://localhost:3000'),
  PUBLIC_URL: z.string().url().default('http://localhost:3000'),
  FRONTEND_DIR: z.string().optional(),
  TRUST_PROXY: bool.default('false'),
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('M3taLearn <no-reply@m3tadevs.com>'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  BILLING_CURRENCY: z.string().regex(/^[A-Z]{3}$/, 'use a 3-letter code such as USD or NGN').default('NGN'),
  TUTOR_PROVIDER: z.enum(['offline', 'anthropic']).default('offline'),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_BASE_URL: z.string().url().default('https://api.anthropic.com'),
  TUTOR_MODEL: z.string().min(1).max(100).default('claude-haiku-5-5'),
  TUTOR_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(100).max(8000).default(3000),
  TUTOR_FIRST_CHUNK_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),
  TUTOR_TOTAL_TIMEOUT_MS: z.coerce.number().int().min(5000).max(300_000).default(60_000),
  TUTOR_STUDENT_DAILY_TOKENS: z.coerce.number().int().min(1000).max(10_000_000).default(100_000),
  TUTOR_GLOBAL_DAILY_TOKENS: z.coerce.number().int().min(1000).max(1_000_000_000).default(2_000_000),
  AUTHORING_USER_DAILY_TOKENS: z.coerce.number().int().min(1000).max(10_000_000).default(100_000),
  AUTHORING_GLOBAL_DAILY_TOKENS: z.coerce.number().int().min(1000).max(1_000_000_000).default(500_000),
  AUTHORING_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(500).max(8000).default(6000),
  FLASHCARDS_USER_DAILY_TOKENS: z.coerce.number().int().min(1000).max(10_000_000).default(60_000),
  FLASHCARDS_GLOBAL_DAILY_TOKENS: z.coerce.number().int().min(1000).max(1_000_000_000).default(1_000_000),
  FLASHCARDS_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(500).max(8000).default(3000),
  PAYSTACK_SECRET_KEY: z.string().optional(),
  PRICE_STUDENT_NAIRA: z.coerce.number().int().min(100).max(1_000_000).default(3500),
  PRICE_SCHOOL_SEAT_NAIRA: z.coerce.number().int().min(100).max(1_000_000).default(2000),
  SESSION_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  SESSION_DAYS_REMEMBER: z.coerce.number().int().min(1).max(365).default(30),
});

/** Everything the AI tutor needs: which model answers, how long it may take, and what it may cost. */
export interface TutorConfig {
  /** `offline` is the built-in rule-based tutor (no external calls); `anthropic` calls the Claude API. */
  readonly provider: 'offline' | 'anthropic';
  readonly apiKey: string | undefined;
  readonly baseUrl: string;
  readonly model: string;
  /** Most tokens one answer may use. */
  readonly maxOutputTokens: number;
  /** Give up if the model has said nothing after this long. */
  readonly firstChunkTimeoutMs: number;
  /** Give up on the whole answer after this long. */
  readonly totalTimeoutMs: number;
  /** Tokens (read plus written) one student may use per UTC day. */
  readonly studentDailyTokens: number;
  /** Tokens everyone together may use per UTC day: the cap on the bill. */
  readonly globalDailyTokens: number;
}

/** Limits on writing quiz questions with AI. The provider, key, model and deadlines are the tutor's. */
export interface AuthoringConfig {
  /** Tokens one teacher or admin may use per UTC day. */
  readonly userDailyTokens: number;
  /** Tokens everyone together may use per UTC day. */
  readonly globalDailyTokens: number;
  /** Most tokens one request to write questions may produce. */
  readonly maxOutputTokens: number;
}

/** Limits on making flashcards from a student's notes with AI. The provider, key, model and deadlines are the tutor's. */
export interface FlashcardsConfig {
  /** Tokens one student may use per UTC day. */
  readonly userDailyTokens: number;
  /** Tokens everyone together may use per UTC day. */
  readonly globalDailyTokens: number;
  /** Most tokens one request to make cards may produce. */
  readonly maxOutputTokens: number;
}

/** Taking money through Paystack. Without a key nothing is sold and nothing is locked. */
export interface PaymentsConfig {
  readonly secretKey: string | undefined;
  /** A test key: Paystack accepts its test cards and no money moves. */
  readonly testMode: boolean;
  /** What one month costs, in kobo. */
  readonly studentKobo: number;
  readonly seatKobo: number;
}

export interface Config {
  readonly env: 'development' | 'test' | 'production';
  readonly port: number;
  readonly databaseUrl: string;
  readonly appSecret: string;
  readonly allowedOrigins: readonly string[];
  readonly publicUrl: string;
  readonly frontendDir: string | undefined;
  readonly trustProxy: boolean;
  readonly smtpUrl: string | undefined;
  readonly mailFrom: string;
  readonly logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  /** ISO 4217 code shown next to money in the admin dashboard. Amounts are stored as whole minor units (cents/kobo). */
  readonly billingCurrency: string;
  readonly tutor: TutorConfig;
  readonly authoring: AuthoringConfig;
  readonly flashcards: FlashcardsConfig;
  readonly payments: PaymentsConfig;
  readonly sessionDays: number;
  readonly sessionDaysRemember: number;
  /** Cookies are Secure everywhere except local development and tests. */
  readonly secureCookies: boolean;
}

/** Reads and validates the environment once. The process refuses to start on a bad or missing setting. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n  ');
    throw new Error(`Invalid configuration:\n  ${problems}`);
  }
  const e = parsed.data;
  if (e.TUTOR_PROVIDER === 'anthropic' && !e.ANTHROPIC_API_KEY) throw new Error('Invalid configuration:\n  ANTHROPIC_API_KEY: required when TUTOR_PROVIDER=anthropic');
  if (e.NODE_ENV === 'production' && e.TUTOR_PROVIDER === 'anthropic' && !e.ANTHROPIC_BASE_URL.startsWith('https://')) throw new Error('ANTHROPIC_BASE_URL must be https:// in production');
  if (e.TUTOR_FIRST_CHUNK_TIMEOUT_MS > e.TUTOR_TOTAL_TIMEOUT_MS) throw new Error('Invalid configuration:\n  TUTOR_FIRST_CHUNK_TIMEOUT_MS: must not be longer than TUTOR_TOTAL_TIMEOUT_MS');
  const origins = e.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter((o) => o.length > 0);
  for (const origin of origins) {
    if (!/^https?:\/\/[^/\s]+$/.test(origin)) throw new Error(`ALLOWED_ORIGINS has a bad entry: ${origin} (use scheme://host[:port], no path)`);
  }
  if (e.PAYSTACK_SECRET_KEY) {
    // Never repeat the value: it is a secret, even when it is wrong.
    if (!/^sk_(test|live)_\w+$/.test(e.PAYSTACK_SECRET_KEY)) throw new Error('Invalid configuration:\n  PAYSTACK_SECRET_KEY: use the secret key from Paystack, which starts with sk_test_ or sk_live_');
    if (e.BILLING_CURRENCY !== 'NGN') throw new Error('Invalid configuration:\n  BILLING_CURRENCY: must be NGN when PAYSTACK_SECRET_KEY is set');
  }
  if (e.NODE_ENV === 'production') {
    if (e.PAYSTACK_SECRET_KEY?.startsWith('sk_test_')) throw new Error('PAYSTACK_SECRET_KEY is a test key: anyone could get a plan with a test card. Use the live key in production');
    if (e.APP_SECRET.startsWith('change-me')) throw new Error('APP_SECRET is still the example value');
    if (origins.some((o) => o.startsWith('http://'))) throw new Error('ALLOWED_ORIGINS must be https:// in production');
  }
  return {
    env: e.NODE_ENV,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL,
    appSecret: e.APP_SECRET,
    allowedOrigins: origins,
    publicUrl: e.PUBLIC_URL.replace(/\/$/, ''),
    frontendDir: e.FRONTEND_DIR,
    trustProxy: e.TRUST_PROXY,
    smtpUrl: e.SMTP_URL && e.SMTP_URL.length > 0 ? e.SMTP_URL : undefined,
    mailFrom: e.MAIL_FROM,
    logLevel: e.LOG_LEVEL,
    billingCurrency: e.BILLING_CURRENCY,
    tutor: {
      provider: e.TUTOR_PROVIDER,
      apiKey: e.ANTHROPIC_API_KEY && e.ANTHROPIC_API_KEY.length > 0 ? e.ANTHROPIC_API_KEY : undefined,
      baseUrl: e.ANTHROPIC_BASE_URL.replace(/\/$/, ''),
      model: e.TUTOR_MODEL,
      maxOutputTokens: e.TUTOR_MAX_OUTPUT_TOKENS,
      firstChunkTimeoutMs: e.TUTOR_FIRST_CHUNK_TIMEOUT_MS,
      totalTimeoutMs: e.TUTOR_TOTAL_TIMEOUT_MS,
      studentDailyTokens: e.TUTOR_STUDENT_DAILY_TOKENS,
      globalDailyTokens: e.TUTOR_GLOBAL_DAILY_TOKENS,
    },
    authoring: { userDailyTokens: e.AUTHORING_USER_DAILY_TOKENS, globalDailyTokens: e.AUTHORING_GLOBAL_DAILY_TOKENS, maxOutputTokens: e.AUTHORING_MAX_OUTPUT_TOKENS },
    flashcards: { userDailyTokens: e.FLASHCARDS_USER_DAILY_TOKENS, globalDailyTokens: e.FLASHCARDS_GLOBAL_DAILY_TOKENS, maxOutputTokens: e.FLASHCARDS_MAX_OUTPUT_TOKENS },
    payments: { secretKey: e.PAYSTACK_SECRET_KEY || undefined, testMode: e.PAYSTACK_SECRET_KEY?.startsWith('sk_test_') ?? false, studentKobo: e.PRICE_STUDENT_NAIRA * 100, seatKobo: e.PRICE_SCHOOL_SEAT_NAIRA * 100 },
    sessionDays: e.SESSION_DAYS,
    sessionDaysRemember: e.SESSION_DAYS_REMEMBER,
    secureCookies: e.NODE_ENV === 'production',
  };
}
