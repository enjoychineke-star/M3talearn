-- Classes module tables. teacher_id / student_id are auth-module user ids, deliberately not foreign keys.

CREATE TABLE classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL,
  name text NOT NULL,
  subject text NOT NULL,
  -- Eight characters from an alphabet without 0, 1, I, L or O. Shown to people as XXXX-XXXX.
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-HJKMNP-Z2-9]{8}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX classes_teacher ON classes (teacher_id, created_at);

CREATE TABLE class_members (
  class_id uuid NOT NULL REFERENCES classes (id) ON DELETE CASCADE,
  student_id uuid NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, student_id)
);
CREATE INDEX class_members_student ON class_members (student_id);
