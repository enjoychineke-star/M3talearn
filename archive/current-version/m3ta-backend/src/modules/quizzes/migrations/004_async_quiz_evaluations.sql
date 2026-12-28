-- Phase 3: Asynchronous Quiz Evaluation Pipeline
-- In national-scale peak quiz loads (100,000+ students taking WAEC / JAMB mocks),
-- quiz answers are ingested asynchronously and graded via the background worker queue.

CREATE TABLE async_quiz_evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES quiz_attempts (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  job_id text,
  result jsonb,
  error text,
  queued_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX async_quiz_evaluations_attempt ON async_quiz_evaluations (attempt_id);
CREATE INDEX async_quiz_evaluations_user ON async_quiz_evaluations (user_id, status);
