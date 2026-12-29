-- Exams module: timed JAMB practice papers. user_id belongs to auth and question ids to quizzes, so neither is a foreign key.
CREATE TABLE exam_papers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('full', 'short')),
  -- [{ "subject": "Use of English", "from": 0, "count": 60 }, ...]: which questions belong to which subject.
  sections jsonb NOT NULL,
  -- [{ "id": question id, "order": [2, 0, 3, 1] }, ...]: the order of the options on this student's paper.
  items jsonb NOT NULL,
  -- { "12": 3 }: question number to the option chosen, as its place on the paper.
  answers jsonb NOT NULL DEFAULT '{}',
  started_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  finished_at timestamptz,
  result jsonb,
  CHECK ((finished_at IS NULL) = (result IS NULL))
);
CREATE UNIQUE INDEX exam_papers_one_open ON exam_papers (user_id) WHERE finished_at IS NULL;
CREATE INDEX exam_papers_history ON exam_papers (user_id, started_at DESC);
