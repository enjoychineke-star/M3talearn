-- Quizzes a teacher has set for a class. Who has done one is not stored here: it is read from the quizzes module's results.
-- topic_id is a quizzes-module topic id; not a foreign key. The name and subject are kept as they were when it was set.
CREATE TABLE class_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id uuid NOT NULL REFERENCES classes (id) ON DELETE CASCADE,
  topic_id text NOT NULL,
  topic text NOT NULL,
  subject text NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  due_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX class_assignments_class ON class_assignments (class_id, due_at DESC);
