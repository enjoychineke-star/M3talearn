-- Essay marking module: prompts, student submissions, AI rubric evaluation, and teacher override.
-- student_id and created_by reference auth users without cross-module foreign keys.

CREATE TABLE essay_prompts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  prompt text NOT NULL,
  subject text NOT NULL,
  level text NOT NULL,
  max_words int NOT NULL DEFAULT 600,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE essay_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prompt_id uuid NOT NULL REFERENCES essay_prompts (id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  student_name text NOT NULL,
  content text NOT NULL CHECK (char_length(content) >= 10),
  word_count int NOT NULL,
  ai_score int NOT NULL,
  ai_band text NOT NULL,
  ai_feedback jsonb NOT NULL,
  teacher_score int,
  teacher_band text,
  teacher_feedback text,
  teacher_override boolean NOT NULL DEFAULT false,
  reviewed_by uuid,
  reviewed_at timestamptz,
  status text NOT NULL DEFAULT 'marked' CHECK (status IN ('submitted', 'marked', 'reviewed')),
  submitted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX essay_submissions_student ON essay_submissions (student_id, submitted_at DESC);
CREATE INDEX essay_submissions_prompt ON essay_submissions (prompt_id, status);
