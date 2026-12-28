/** The six classes of Nigerian secondary school. */
export const LEVELS = ['jss1', 'jss2', 'jss3', 'ss1', 'ss2', 'ss3'] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_NAMES: Readonly<Record<Level, string>> = { jss1: 'JSS 1', jss2: 'JSS 2', jss3: 'JSS 3', ss1: 'SS 1', ss2: 'SS 2', ss3: 'SS 3' };

const isSenior = (level: Level): boolean => level.startsWith('ss');

/** The exam a class is working towards: WAEC for the whole of senior secondary, BECE for the last junior year. */
export const examFor = (level: Level | null): 'WAEC' | 'BECE' | null => (level === null ? null : isSenior(level) ? 'WAEC' : level === 'jss3' ? 'BECE' : null);

/**
 * The classes whose topics a student sees: their own year and the earlier years of the same stage, because WAEC and
 * BECE cover the whole stage. Null (no class chosen) means everything.
 */
export const levelsFor = (level: Level | null): Level[] | null =>
  level === null ? null : LEVELS.filter((l) => isSenior(l) === isSenior(level) && LEVELS.indexOf(l) <= LEVELS.indexOf(level));

/** Reads the class out of a curriculum topic id such as `mathematics.ss1.indices`. */
export const levelOfTopicId = (id: string): Level | null => LEVELS.find((l) => l === id.split('.')[1]) ?? null;
