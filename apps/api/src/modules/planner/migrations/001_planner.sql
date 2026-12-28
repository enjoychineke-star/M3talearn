-- Planner module: a student's weekly study plan and its sessions. user_id belongs to the auth module and topic_id
-- to the quizzes module; neither is a foreign key, so each module can move to its own database later.

CREATE TABLE study_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  -- A Monday, on the student's own calendar.
  week_start date NOT NULL,
  generated_at timestamptz NOT NULL,
  summary text NOT NULL,
  reasons jsonb NOT NULL,
  constraints jsonb NOT NULL,
  variation int NOT NULL DEFAULT 0,
  -- One plan per student per week; generating again replaces it.
  UNIQUE (user_id, week_start)
);

CREATE TABLE plan_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES study_plans (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  day date NOT NULL,
  start_time text NOT NULL CHECK (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time text NOT NULL CHECK (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  topic_id text NOT NULL,
  topic text NOT NULL,
  subject text NOT NULL,
  priority text NOT NULL CHECK (priority IN ('high', 'normal')),
  tasks jsonb NOT NULL,
  -- Planned length: what a ticked session counts as study time.
  minutes int NOT NULL CHECK (minutes BETWEEN 1 AND 480),
  done boolean NOT NULL DEFAULT false,
  done_at timestamptz
);
CREATE INDEX plan_sessions_user_day ON plan_sessions (user_id, day);
CREATE INDEX plan_sessions_plan ON plan_sessions (plan_id);
