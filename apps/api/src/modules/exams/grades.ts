/** WAEC grades with the marks usually quoted for them. WAEC sets its own marks each year, so pages call this an estimate. */
const GRADES = [[75, 'A1'], [70, 'B2'], [65, 'B3'], [60, 'C4'], [55, 'C5'], [50, 'C6'], [45, 'D7'], [40, 'E8'], [0, 'F9']] as const;
export type Grade = (typeof GRADES)[number][1];

export const gradeOf = (score: number): Grade => GRADES.find(([least]) => score >= least)?.[1] ?? 'F9';
/** C6 or better: what universities count. */
export const isCredit = (grade: Grade): boolean => /^[ABC]/.test(grade);
