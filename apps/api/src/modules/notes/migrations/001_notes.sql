-- Notes module: a student's own study notes (plain text). They are the source material for flashcards.
-- user_id is an auth user id, not a foreign key.

CREATE TABLE notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (char_length(body) <= 20000),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX notes_by_user ON notes (user_id, updated_at DESC);
