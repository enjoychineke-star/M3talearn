-- Classes module: classroom cohort homework assignments.
-- Teachers assign curriculum topics or quizzes to class cohorts with deadlines.
-- teacher_id is an auth-module user id, deliberately not a foreign key.

CREATE TABLE class_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id uuid NOT NULL REFERENCES classes (id) ON DELETE CASCADE,
  teacher_id uuid NOT NULL,
  topic_id text NOT NULL CHECK (char_length(topic_id) BETWEEN 1 AND 120),
  title text NOT NULL CHECK (char_length(title) BETWEEN 2 AND 120),
  instructions text,
  due_date timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX class_assignments_class ON class_assignments (class_id, due_date ASC);
CREATE INDEX class_assignments_teacher ON class_assignments (teacher_id);
