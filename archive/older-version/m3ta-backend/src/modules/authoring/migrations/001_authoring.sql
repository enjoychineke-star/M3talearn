-- Authoring module: questions waiting for a teacher's decision, and what writing them cost.
-- topic_id is a curriculum topic id and created_by / reviewed_by are auth user ids; none are foreign keys.
-- A question only reaches students when it is approved: approving copies it into the quizzes module's bank.

CREATE TABLE question_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic_id text NOT NULL,
  difficulty smallint NOT NULL CHECK (difficulty BETWEEN 1 AND 3),
  prompt text NOT NULL,
  -- Four answers; the correct one is always first.
  options jsonb NOT NULL CHECK (jsonb_typeof(options) = 'array' AND jsonb_array_length(options) = 4),
  explanation text NOT NULL,
  -- {"expression": "...", "decimalPlaces": n}: how code can recompute the correct answer, when it is a number.
  numeric_check jsonb,
  -- passed: code recomputed the answer. unchecked: nothing to recompute, a person must check the working. failed: code disagreed.
  check_status text NOT NULL CHECK (check_status IN ('passed', 'unchecked', 'failed')),
  check_note text NOT NULL DEFAULT '',
  source text NOT NULL CHECK (source IN ('ai', 'teacher')),
  -- withdrawn: approved once, then taken back out of the quiz bank.
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  -- A draft that failed its check is rejected on arrival, so it can never be approved.
  CHECK (check_status <> 'failed' OR status = 'rejected'),
  -- The normalised prompt, to stop the same question being drafted twice for one topic.
  prompt_key text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text NOT NULL DEFAULT '',
  published_question_id text
);
-- The same question cannot be queued twice for a topic. A draft that failed its check does not count, so a corrected
-- version of the same question can be drafted later.
CREATE UNIQUE INDEX question_drafts_once ON question_drafts (topic_id, prompt_key) WHERE check_status <> 'failed';
CREATE INDEX question_drafts_queue ON question_drafts (status, created_at DESC);
CREATE INDEX question_drafts_topic ON question_drafts (topic_id, status);

-- One row per request to write questions: who, for what, what came out, what it cost.
CREATE TABLE authoring_runs (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  topic_id text NOT NULL,
  requested int NOT NULL,
  created int NOT NULL,
  rejected int NOT NULL,
  duplicates int NOT NULL,
  tokens int NOT NULL,
  model text NOT NULL,
  outcome text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE authoring_usage (
  day date NOT NULL,
  scope text NOT NULL,
  tokens bigint NOT NULL DEFAULT 0,
  requests int NOT NULL DEFAULT 0,
  PRIMARY KEY (day, scope)
);
