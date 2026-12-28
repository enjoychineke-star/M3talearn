import { z } from 'zod';

const noControlChars = (s: string): boolean => !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(s);

/** What every admin list accepts on the query string. Per-list values (status, filter, sort) are checked in the service. */
export const listQuery = z.object({
  q: z.string().trim().max(80).default(''),
  status: z.string().max(20).default(''),
  filter: z.string().max(40).default(''),
  sort: z.string().max(20).default(''),
  dir: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
});
export type ListQuery = z.infer<typeof listQuery>;

export const idParams = z.object({ id: z.string().min(1).max(64) });
export const statusBody = z.object({ status: z.enum(['active', 'suspended']) });
export const statusParams = z.object({ kind: z.enum(['schools', 'teachers', 'students']), id: z.string().min(1).max(64) });

export const REPORT_TYPES = ['schools', 'teachers', 'students', 'subscriptions', 'revenue'] as const;
export const RANGES = ['30d', '90d', '12m', 'all'] as const;
export const reportParams = z.object({ type: z.enum(REPORT_TYPES) });
export const reportQuery = z.object({ range: z.enum(RANGES) });
export type ReportType = (typeof REPORT_TYPES)[number];
export type ReportRange = (typeof RANGES)[number];

export const announcementBody = z.object({
  title: z.string().trim().min(3, 'Give it a title (at least 3 characters).').max(80, 'Keep the title under 80 characters.').refine(noControlChars, 'No control characters, please.'),
  body: z.string().trim().min(10, 'Write at least 10 characters.').max(600, 'Keep it under 600 characters.').refine(noControlChars, 'No control characters, please.'),
  audience: z.enum(['everyone', 'teachers', 'students', 'school']),
  schoolId: z.string().uuid('Choose a school.').optional(),
  level: z.enum(['info', 'important']),
});
export type AnnouncementInput = z.infer<typeof announcementBody>;

export const PLANS = ['free', 'pro', 'school', 'campus'] as const;
export type Plan = (typeof PLANS)[number];
export const PLAN_LABEL: Readonly<Record<Plan, string>> = { free: 'Free', pro: 'Student Pro', school: 'School', campus: 'Campus' };

export const ACCOUNT_STATUSES = ['active', 'trial', 'suspended'] as const;
export const PERSON_STATUSES = ['active', 'suspended'] as const;
export const SUB_STATUSES = ['active', 'trialing', 'past_due', 'canceled'] as const;

export const referenceParams = z.object({ reference: z.string().min(1).max(120) });
export const checkoutBody = z.object({
  plan: z.enum(['pro', 'school', 'campus']),
  provider: z.enum(['paystack', 'flutterwave']),
  seats: z.coerce.number().int().min(1).max(50000).optional(),
  schoolId: z.string().uuid().optional(),
  callbackUrl: z.string().url().optional(),
});
export type CheckoutBody = z.infer<typeof checkoutBody>;

export const upgradeSeatsBody = z.object({
  additionalSeats: z.coerce.number().int().min(1).max(10000),
});
export type UpgradeSeatsBody = z.infer<typeof upgradeSeatsBody>;
