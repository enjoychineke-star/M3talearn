/**
 * What needs a plan once the free days are over. Everything else stays open: reading and studying what a student
 * already made, a teacher's classes and set quizzes, results, My path and the community. Checked by test/payments.test.ts.
 */
export const PAID_ROUTES: ReadonlySet<string> = new Set([
  'POST /api/quizzes',
  'POST /api/exams',
  'POST /api/tutor/messages',
  'POST /api/planner/generate',
  'POST /api/notes',
  'POST /api/flashcards/decks',
  'POST /api/flashcards/decks/:id/cards',
  'POST /api/flashcards/generate',
  'POST /api/community/posts/:id/save',
  'POST /api/community/posts/:id/take',
]);
