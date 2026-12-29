-- The questions M3taLearn started with went straight into the quiz bank, so no teacher had looked at them.
-- One row each time a teacher or admin has decided on one. question_id belongs to the quizzes module; not a foreign key.
CREATE TABLE question_reviews (
  question_id text PRIMARY KEY,
  decision text NOT NULL CHECK (decision IN ('confirm', 'withdraw')),
  note text NOT NULL DEFAULT '',
  reviewed_by uuid NOT NULL,
  reviewed_at timestamptz NOT NULL
);
