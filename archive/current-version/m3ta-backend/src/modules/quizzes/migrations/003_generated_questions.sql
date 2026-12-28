-- Review queue for AI-generated questions.
-- In exam prep, an AI-written wrong answer is worse than no question at all.
-- A question stays in 'pending' status and is NEVER served to students until a teacher approves it.

CREATE TABLE generated_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic_id text NOT NULL REFERENCES topics (id),
  difficulty smallint NOT NULL CHECK (difficulty BETWEEN 1 AND 3),
  prompt text NOT NULL,
  -- Four options; correct option is always index 0.
  options jsonb NOT NULL CHECK (jsonb_typeof(options) = 'array' AND jsonb_array_length(options) = 4),
  explanation text NOT NULL,
  numeric_verified boolean NOT NULL DEFAULT false,
  numeric_check_reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_by uuid NOT NULL,
  reviewed_by uuid,
  reviewed_at timestamptz,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX generated_questions_status ON generated_questions (status, topic_id);
