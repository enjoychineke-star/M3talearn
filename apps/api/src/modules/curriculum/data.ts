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
  /** Shown with the subject when something about what it covers needs saying. */
  readonly note: string | null;
  /** The senior streams that usually take it. */
  readonly tracks: readonly Track[];
  /** JAMB offers it. */
  readonly jamb: boolean;
  /** Topic names in teaching order, separated by ";". */
  readonly levels: Readonly<Record<Level, string>>;
}

const PARSED = new Map(Object.entries(NOTES).map(([id, text]) => [id, parseNotes(text)]));

/**
 * What junior classes call it. Physics, Chemistry, Biology, Literature and Government are subjects of their own only from
 * SS 1: before that a school teaches them inside these. The notes stay in one file per senior subject and a topic keeps
 * its id (`physics.jss1.…`), so a student's results stay with it.
 */
const JUNIOR_SUBJECT: Readonly<Partial<Record<SubjectId, SchoolSubject>>> = {
  physics: 'basicscience', chemistry: 'basicscience', biology: 'basicscience', literature: 'english', government: 'civic',
};
type SchoolSubject = SubjectId | 'basicscience';

/** The subject a class studies these notes under. */
const taughtAs = (id: string, level: Level): string => (level.startsWith('jss') ? (JUNIOR_SUBJECT[id as SubjectId] ?? id) : id);

function subject(id: SchoolSubject, name: string, note: string | null, tracks: readonly Track[], jamb: boolean): SubjectSeed {
  const topics = PARSED.get(id) ?? [];
  const names = (level: Level): string => topics.filter((t) => t.level === level).map((t) => t.name).join('; ');
  return { id, name, note, tracks, jamb, levels: { jss1: names('jss1'), jss2: names('jss2'), jss3: names('jss3'), ss1: names('ss1'), ss2: names('ss2'), ss3: names('ss3') } };
}

export const SUBJECTS: readonly SubjectSeed[] = [
  subject('mathematics', 'Mathematics', null, ['science', 'arts', 'commercial'], true),
  subject('english', 'English Language', null, ['science', 'arts', 'commercial'], true),
  subject('basicscience', 'Basic Science', 'The physics, chemistry and biology of JSS 1 to 3. Some schools call it Intermediate Science, or Basic Science and Technology.', [], false),
  subject('physics', 'Physics', null, ['science'], true),
  subject('chemistry', 'Chemistry', null, ['science'], true),
  subject('biology', 'Biology', null, ['science', 'arts', 'commercial'], true),
  subject('crs', 'Christian Religious Studies', null, ['arts'], true),
  subject('literature', 'Literature in English', 'WAEC and NECO change the set texts, so the exam list for the current year must be checked.', ['arts'], true),
  subject('government', 'Government', null, ['arts', 'commercial'], true),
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
  /** The subject its class studies it under, which for a junior class may not be the one its id starts with. */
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
  const count = new Map<string, number>();
  return subjects.flatMap((subject) =>
    LEVELS.flatMap((level) =>
      subject.levels[level]
        .split(';')
        .map((raw) => raw.trim())
        .filter((name) => name.length > 0)
        .map((name) => {
          const slug = slugify(name);
          const taught = taughtAs(subject.id, level);
          const position = (count.get(`${taught}.${level}`) ?? 0) + 1;
          count.set(`${taught}.${level}`, position);
          return { id: `${subject.id}.${level}.${slug}`, subject: taught, level, slug, name, position };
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
      const taught = SUBJECTS.find((x) => x.id === taughtAs(s.id, t.level)) ?? s;
      return [id, { id, name: t.name, subjectId: taught.id, subjectName: taught.name, level: t.level, summary: t.summary, facts: t.facts }] as const;
    }),
  ),
);
