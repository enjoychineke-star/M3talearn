import { z } from 'zod';
import { emailSchema, nameSchema } from '../auth/index.js';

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

const place = z.string().trim().max(80, 'Keep it under 80 characters.').refine(noControlChars, 'No control characters, please.').default('');
export const schoolBody = z.object({
  name: z.string().trim().min(2, 'Use at least 2 characters.').max(120, 'Keep it under 120 characters.').refine(noControlChars, 'No control characters, please.'),
  city: place,
  country: place,
  plan: z.enum(['free', 'pro', 'school', 'campus']),
  /** Ignored for a suspended school: re-activating it is its own step. */
  status: z.enum(['active', 'trial']),
  seats: z.number().int('Use a whole number.').min(0, 'Use 0 or more.').max(1_000_000, 'That is too many.'),
});
export type SchoolInput = z.infer<typeof schoolBody>;

export const inviteBody = z.object({ name: nameSchema, email: emailSchema, schoolId: z.string().uuid('Choose a school.').optional() });
export type InviteInput = z.infer<typeof inviteBody>;
/** null takes the person out of their school. */
export const moveBody = z.object({ schoolId: z.string().uuid('Choose a school.').nullable() });
export const personParams = z.object({ kind: z.enum(['teachers', 'students']), id: z.string().min(1).max(64) });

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
export const PLAN_LABEL: Readonly<Record<Plan, string>> = { free: 'Free', pro: 'Student Pro', school: 'School', campus: 'School group' };

export const ACCOUNT_STATUSES = ['active', 'trial', 'suspended'] as const;
export const PERSON_STATUSES = ['active', 'suspended'] as const;
export const SUB_STATUSES = ['active', 'trialing', 'past_due', 'canceled'] as const;
