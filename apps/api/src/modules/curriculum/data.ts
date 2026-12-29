// The subject catalogue across the six secondary-school classes (JSS1 to SS3), following the shape of the Nigerian national
// curriculum (NERDC basic education for JSS, senior secondary for SS) and the WAEC, NECO and JAMB syllabuses.
//
// The topics come from the study notes in ./notes: one entry there is one topic here. Everything was written from general
// knowledge of those syllabuses, NOT copied from an official document. A Nigerian teacher of each subject should review it
// before students rely on it. The server syncs the catalogue into the database on start-up (new topics are added, renamed
// ones updated, removed ones retired, never deleted).

import { LEVELS, type Level } from '../../platform/levels.js';
import { NOTES, parseNotes, type Fact, type SubjectId } from './notes/index.js';

export { LEVEL_NAMES, LEVELS } from '../../platform/levels.js';
export type { Level } from '../../platform/levels.js';

/** The three streams of senior secondary school. */
export const TRACKS = ['science', 'arts', 'commercial'] as const;
export type Track = (typeof TRACKS)[number];

export interface SubjectSeed {
  readonly id: string;
  readonly name: string;
  /** Shown with the subject when its junior-secondary content is a foundation taken from another school subject. */
  readonly note: string | null;
  /** The senior streams that usually take it. */
  readonly tracks: readonly Track[];
  /** JAMB offers it. */
  readonly jamb: boolean;
  /** Topic names in teaching order, separated by ";". */
  readonly levels: Readonly<Record<Level, string>>;
}

const PARSED = new Map(Object.entries(NOTES).map(([id, text]) => [id, parseNotes(text)]));

function subject(id: SubjectId, name: string, note: string | null, tracks: readonly Track[], jamb: boolean): SubjectSeed {
  const topics = PARSED.get(id) ?? [];
  const names = (level: Level): string => topics.filter((t) => t.level === level).map((t) => t.name).join('; ');
  return { id, name, note, tracks, jamb, levels: { jss1: names('jss1'), jss2: names('jss2'), jss3: names('jss3'), ss1: names('ss1'), ss2: names('ss2'), ss3: names('ss3') } };
}

export const SUBJECTS: readonly SubjectSeed[] = [
  subject('mathematics', 'Mathematics', null, ['science', 'arts', 'commercial'], true),
  subject('english', 'English Language', null, ['science', 'arts', 'commercial'], true),
  subject('physics', 'Physics', 'JSS 1 to 3 are the physics strands of Basic Science and Technology. Physics is a separate subject from SS 1.', ['science'], true),
  subject('chemistry', 'Chemistry', 'JSS 1 to 3 are the chemistry strands of Basic Science and Technology. Chemistry is a separate subject from SS 1.', ['science'], true),
  subject('biology', 'Biology', 'JSS 1 to 3 are the biology strands of Basic Science and Technology. Biology is a separate subject from SS 1.', ['science', 'arts', 'commercial'], true),
  subject('crs', 'Christian Religious Studies', null, ['arts'], true),
  subject('literature', 'Literature in English', 'JSS 1 to 3 are the literature component of English Studies. Literature in English is a separate subject from SS 1. WAEC and NECO change the set texts, so the exam list for the current year must be checked.', ['arts'], true),
  subject('government', 'Government', 'JSS 1 to 3 are the civic education and social studies foundation for Government. Government is a separate subject from SS 1.', ['arts', 'commercial'], true),
  subject('irs', 'Islamic Religious Studies', null, ['arts'], true),
  subject('civic', 'Civic Education', null, ['science', 'arts', 'commercial'], false),
  subject('economics', 'Economics', null, ['science', 'arts', 'commercial'], true),
  subject('commerce', 'Commerce', null, ['commercial'], true),
  subject('accounting', 'Financial Accounting', null, ['commercial'], true),
  subject('geography', 'Geography', null, ['science', 'arts', 'commercial'], true),
  subject('history', 'History', null, ['arts'], true),
  subject('agriculture', 'Agricultural Science', null, ['science'], true),
  subject('computer', 'Computer Studies', null, ['science', 'arts', 'commercial'], true),
  subject('furthermaths', 'Further Mathematics', null, ['science'], false),
  subject('socialstudies', 'Social Studies', null, [], false),
  subject('businessstudies', 'Business Studies', null, [], false),
  subject('basictechnology', 'Basic Technology', null, [], false),
  subject('homeeconomics', 'Home Economics', null, [], false),
  subject('phe', 'Physical and Health Education', null, [], false),
];

export interface TopicSeed {
  readonly id: string;
  readonly subject: string;
  readonly level: Level;
  readonly slug: string;
  readonly name: string;
  readonly position: number;
}

export const slugify = (name: string): string =>
  name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Every topic with its stable id (`subject.level.slug`), in teaching order. */
export function topicSeeds(subjects: readonly SubjectSeed[] = SUBJECTS): TopicSeed[] {
  return subjects.flatMap((subject) =>
    LEVELS.flatMap((level) =>
      subject.levels[level]
        .split(';')
        .map((raw) => raw.trim())
        .filter((name) => name.length > 0)
        .map((name, index) => {
          const slug = slugify(name);
          return { id: `${subject.id}.${level}.${slug}`, subject: subject.id, level, slug, name, position: index + 1 };
        }),
    ),
  );
}

export interface TopicNotes {
  readonly id: string;
  readonly name: string;
  readonly subjectId: string;
  readonly subjectName: string;
  readonly level: Level;
  readonly summary: string;
  readonly facts: readonly Fact[];
}

/** The study notes of every topic, by topic id. */
export const TOPIC_NOTES: ReadonlyMap<string, TopicNotes> = new Map(
  SUBJECTS.flatMap((s) =>
    (PARSED.get(s.id) ?? []).map((t) => {
      const id = `${s.id}.${t.level}.${slugify(t.name)}`;
      return [id, { id, name: t.name, subjectId: s.id, subjectName: s.name, level: t.level, summary: t.summary, facts: t.facts }] as const;
    }),
  ),
);
