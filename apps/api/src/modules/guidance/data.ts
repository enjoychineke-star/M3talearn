import type { Track } from '../curriculum/index.js';

/** Things a student may enjoy. Each points towards some streams and some courses. */
export const INTERESTS = [
  { id: 'numbers', text: 'I like working with numbers and solving puzzles.', tracks: ['science', 'commercial'] },
  { id: 'build', text: 'I like finding out how things work, fixing them or building them.', tracks: ['science'] },
  { id: 'health', text: 'I want to help sick people or learn how the body works.', tracks: ['science'] },
  { id: 'computers', text: 'I enjoy computers, phones and making things with them.', tracks: ['science'] },
  { id: 'nature', text: 'I like plants, animals, farming or the environment.', tracks: ['science'] },
  { id: 'words', text: 'I enjoy reading, writing stories or speaking well.', tracks: ['arts'] },
  { id: 'argue', text: 'I like debating and standing up for what is fair.', tracks: ['arts'] },
  { id: 'society', text: 'I follow the news, history or how the country is run.', tracks: ['arts', 'commercial'] },
  { id: 'creative', text: 'I love drawing, music, acting, film or design.', tracks: ['arts'] },
  { id: 'faith', text: 'I am interested in religion, culture and how people should live.', tracks: ['arts'] },
  { id: 'business', text: 'I like buying and selling, or I dream of owning a business.', tracks: ['commercial'] },
  { id: 'money', text: 'I like planning money and keeping records.', tracks: ['commercial'] },
  { id: 'teach', text: 'I enjoy explaining things and helping others learn.', tracks: ['arts', 'science'] },
] as const satisfies ReadonlyArray<{ id: string; text: string; tracks: readonly Track[] }>;
export type InterestId = (typeof INTERESTS)[number]['id'];

export const STREAMS: ReadonlyArray<{ id: Track; name: string; about: string; signs: readonly string[]; careers: readonly string[] }> = [
  { id: 'science', name: 'Science', about: 'Physics, Chemistry, Biology and more Mathematics. It leads to medicine, engineering, computing and the sciences.', signs: ['Mathematics', 'Basic Science', 'Physics', 'Chemistry', 'Biology', 'Basic Technology', 'Computer Studies'], careers: ['Doctor', 'Engineer', 'Software developer', 'Pharmacist'] },
  { id: 'arts', name: 'Arts', about: 'Literature, Government, History and Religious Studies. It leads to law, media, languages and public service.', signs: ['English Language', 'Literature in English', 'Government', 'History', 'Social Studies', 'Civic Education', 'Christian Religious Studies', 'Islamic Religious Studies'], careers: ['Lawyer', 'Journalist', 'Diplomat', 'Teacher'] },
  { id: 'commercial', name: 'Commercial', about: 'Accounting, Commerce and Economics. It leads to business, banking, finance and management.', signs: ['Mathematics', 'Business Studies', 'Economics', 'Commerce', 'Financial Accounting'], careers: ['Accountant', 'Banker', 'Entrepreneur', 'Economist'] },
];

export interface Course {
  readonly id: string;
  readonly name: string;
  readonly field: string;
  /** JAMB subjects besides Use of English: these, and then `choose.count` from `choose.from`. */
  readonly needs: readonly string[];
  readonly choose: { readonly count: number; readonly from: readonly string[] } | null;
  readonly interests: readonly InterestId[];
  readonly work: string;
}

const M = 'Mathematics', P = 'Physics', C = 'Chemistry', B = 'Biology', E = 'Economics', G = 'Government', L = 'Literature in English', GEO = 'Geography', H = 'History', CO = 'Commerce', A = 'Financial Accounting', CRS = 'Christian Religious Studies', IRS = 'Islamic Religious Studies', AG = 'Agricultural Science', CS = 'Computer Studies';
const ARTS = [L, G, H, CRS, IRS, E, GEO];
const SOCIAL = [G, E, GEO, H, L, CO, CRS, IRS];

const course = (id: string, name: string, field: string, needs: readonly string[], choose: readonly [number, readonly string[]] | null, interests: readonly InterestId[], work: string): Course => ({ id, name, field, needs, choose: choose ? { count: choose[0], from: choose[1] } : null, interests, work });

/**
 * Common university courses and the JAMB subjects most universities ask for. Written from general knowledge: schools
 * differ and the rules change, so every page that shows this says to check the current JAMB brochure.
 */
export const COURSES: readonly Course[] = [
  course('medicine', 'Medicine and Surgery', 'Health', [B, C, P], null, ['health'], 'Doctor, surgeon, medical researcher'),
  course('nursing', 'Nursing Science', 'Health', [B, C, P], null, ['health', 'teach'], 'Nurse, midwife, public health worker'),
  course('pharmacy', 'Pharmacy', 'Health', [B, C, P], null, ['health', 'numbers'], 'Pharmacist, drug maker'),
  course('medical-lab', 'Medical Laboratory Science', 'Health', [B, C, P], null, ['health', 'build'], 'Laboratory scientist'),
  course('veterinary', 'Veterinary Medicine', 'Health', [B, C, P], null, ['health', 'nature'], 'Animal doctor'),
  course('civil-engineering', 'Civil Engineering', 'Engineering', [M, P, C], null, ['build', 'numbers'], 'Builds roads, bridges and buildings'),
  course('electrical-engineering', 'Electrical and Electronics Engineering', 'Engineering', [M, P, C], null, ['build', 'numbers', 'computers'], 'Power, electronics and telecoms engineer'),
  course('mechanical-engineering', 'Mechanical Engineering', 'Engineering', [M, P, C], null, ['build', 'numbers'], 'Designs machines and engines'),
  course('chemical-engineering', 'Chemical and Petroleum Engineering', 'Engineering', [M, P, C], null, ['build', 'numbers'], 'Oil, gas and factory engineer'),
  course('computer-science', 'Computer Science', 'Computing', [M, P], [1, [C, B, E, GEO, AG, CS]], ['computers', 'numbers', 'build'], 'Software developer, data or security specialist'),
  course('architecture', 'Architecture', 'Environment', [M, P], [1, [C, GEO, B, E]], ['creative', 'build'], 'Architect, designer'),
  course('biochemistry', 'Biochemistry and Microbiology', 'Science', [B, C], [1, [P, M]], ['health', 'nature'], 'Researcher, food and drug scientist'),
  course('mathematics', 'Mathematics and Statistics', 'Science', [M], [2, [P, C, E, GEO]], ['numbers', 'teach'], 'Data analyst, statistician, actuary'),
  course('physics', 'Physics', 'Science', [P, M], [1, [C, B, GEO]], ['build', 'numbers'], 'Scientist, energy or medical physics'),
  course('agriculture', 'Agriculture', 'Environment', [C, B], [1, [P, M, AG, GEO, E]], ['nature', 'business'], 'Farm manager, food producer'),
  course('geography', 'Geography and Environmental Management', 'Environment', [GEO], [2, [M, E, B, P, C, G, AG]], ['nature', 'society'], 'Planner, surveyor, environment officer'),
  course('law', 'Law', 'Law and government', [L], [2, [G, CRS, IRS, H, E]], ['argue', 'words', 'society'], 'Lawyer, judge, legal adviser'),
  course('mass-communication', 'Mass Communication', 'Media and languages', [], [3, [L, G, E, CRS, IRS, H, GEO, CO]], ['words', 'creative', 'society'], 'Journalist, broadcaster, public relations'),
  course('english', 'English and Literary Studies', 'Media and languages', [L], [2, ARTS.filter((s) => s !== L)], ['words', 'teach'], 'Writer, editor, teacher'),
  course('political-science', 'Political Science', 'Law and government', [G], [2, SOCIAL.filter((s) => s !== G)], ['society', 'argue'], 'Public servant, policy adviser'),
  course('international-relations', 'International Relations', 'Law and government', [G], [2, [L, H, E, GEO, CRS, IRS]], ['society', 'words', 'argue'], 'Diplomat, aid worker'),
  course('history', 'History and Diplomatic Studies', 'Law and government', [], [3, [H, G, L, E, CRS, IRS, GEO]], ['society', 'words'], 'Historian, diplomat, teacher'),
  course('theatre-arts', 'Theatre and Film Arts', 'Creative', [L], [2, [G, H, CRS, IRS, E, GEO]], ['creative', 'words'], 'Actor, director, producer'),
  course('religious-studies', 'Religious Studies', 'Society', [], [3, [CRS, IRS, L, G, H, E]], ['faith', 'teach'], 'Religious leader, teacher, counsellor'),
  course('psychology', 'Psychology', 'Society', [], [3, [B, G, E, M, GEO, L, CRS, IRS, C]], ['health', 'teach', 'society'], 'Counsellor, human resources, researcher'),
  course('sociology', 'Sociology', 'Society', [], [3, SOCIAL], ['society', 'teach'], 'Social worker, community development'),
  course('accounting', 'Accounting', 'Business', [M, E], [1, [A, CO, G, GEO]], ['money', 'numbers'], 'Accountant, auditor, tax adviser'),
  course('economics', 'Economics', 'Business', [M, E], [1, [G, GEO, CO, A, H, L]], ['numbers', 'society', 'money'], 'Economist, analyst, banker'),
  course('business-administration', 'Business Administration', 'Business', [M, E], [1, [CO, A, G, GEO]], ['business', 'money'], 'Manager, business owner'),
  course('banking-finance', 'Banking and Finance', 'Business', [M, E], [1, [A, CO, G, GEO]], ['money', 'numbers'], 'Banker, investment analyst'),
  course('marketing', 'Marketing', 'Business', [M, E], [1, [CO, A, G, GEO]], ['business', 'creative', 'words'], 'Brand and sales manager'),
  course('public-administration', 'Public Administration', 'Law and government', [G, E], [1, [M, GEO, H, CO, L]], ['society', 'money'], 'Local or federal government officer'),
];
