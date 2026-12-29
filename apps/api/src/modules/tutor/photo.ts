import { z } from 'zod';

/** The website shrinks photos to well under this before sending them. */
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
/** Room for the photo as base64 (a third bigger) plus the message around it. */
export const PHOTO_BODY_LIMIT = Math.ceil((MAX_PHOTO_BYTES * 4) / 3) + 64 * 1024;
/** The most any single photo costs to read, whatever its size: larger ones are scaled down before the model sees them. */
export const PHOTO_TOKENS = 4784;

export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type PhotoType = (typeof PHOTO_TYPES)[number];

/** A photo on its way to the model. It is never stored. */
export interface Photo {
  readonly type: PhotoType;
  /** Base64, without a data: prefix. */
  readonly data: string;
}

/** Whether the first bytes are really those of the format it claims to be. */
export function looksLike(type: PhotoType, data: string): boolean {
  const head = Buffer.from(data.slice(0, 24), 'base64');
  switch (type) {
    case 'image/jpeg':
      return head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    case 'image/png':
      return head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/webp':
      return head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP';
  }
}

export const photoSchema = z
  .object({
    type: z.enum(PHOTO_TYPES, { message: 'Use a JPEG, PNG or WebP photo.' }),
    data: z
      .string()
      .min(100, 'That photo is empty.')
      .max(Math.ceil(MAX_PHOTO_BYTES / 3) * 4, 'That photo is too large.')
      .refine((s) => s.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(s), 'That photo could not be read.'),
  })
  .refine((p) => looksLike(p.type, p.data), { message: 'That file is not a photo we can read.', path: ['data'] });
