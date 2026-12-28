-- Quizzes module tables. user_id columns hold auth-module user ids but are deliberately NOT foreign keys:
-- modules do not reference each other's tables, so each can move to its own database later.

CREATE TABLE topics (
  id text PRIMARY KEY,
  name text NOT NULL,
  subject text NOT NULL
);

CREATE TABLE questions (
  id text PRIMARY KEY,
  topic_id text NOT NULL REFERENCES topics (id),
  difficulty smallint NOT NULL CHECK (difficulty BETWEEN 1 AND 3),
  prompt text NOT NULL,
  -- Four answers; the correct one is always index 0. The server shuffles them per delivery.
  options jsonb NOT NULL CHECK (jsonb_typeof(options) = 'array' AND jsonb_array_length(options) = 4),
  explanation text NOT NULL
);
CREATE INDEX questions_topic ON questions (topic_id, difficulty);

-- A student's confidence is written only by the evaluator, never by a request body.
CREATE TABLE student_confidence (
  user_id uuid PRIMARY KEY,
  confidence int NOT NULL CHECK (confidence BETWEEN 5 AND 98),
  last_delta int NOT NULL DEFAULT 0,
  delta_label text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE student_subjects (
  user_id uuid NOT NULL,
  subject text NOT NULL,
  score int NOT NULL CHECK (score BETWEEN 0 AND 100),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, subject)
);

CREATE TABLE quiz_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  topic_id text NOT NULL REFERENCES topics (id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done', 'abandoned')),
  -- The difficulty the next question should be near, and the question currently on screen.
  difficulty smallint NOT NULL DEFAULT 2,
  current_question_id text REFERENCES questions (id),
  current_order smallint[],
  shown_at timestamptz,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  correct int,
  total int,
  percent int,
  confidence_before int,
  confidence_after int,
  subject_before int,
  subject_after int
);
-- A student has at most one quiz in progress; starting another abandons the old one.
CREATE UNIQUE INDEX quiz_attempts_one_active ON quiz_attempts (user_id) WHERE status = 'active';
CREATE INDEX quiz_attempts_done ON quiz_attempts (user_id, finished_at DESC) WHERE status = 'done';

CREATE TABLE quiz_answers (
  attempt_id uuid NOT NULL REFERENCES quiz_attempts (id) ON DELETE CASCADE,
  position smallint NOT NULL,
  question_id text NOT NULL REFERENCES questions (id),
  difficulty smallint NOT NULL,
  correct boolean NOT NULL,
  ms int NOT NULL,
  chosen smallint NOT NULL,
  answered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (attempt_id, position)
);
