-- Quizzes of 5 to 60 questions, on one topic or on a whole subject, that do not repeat questions a student has seen.

-- Questions with the same concept ask about the same idea in another way. NULL means nobody has said.
ALTER TABLE questions ADD COLUMN concept text;
-- 'built-in' questions are made by the app from the curriculum notes and replaced when those change; 'built-in-old' ones
-- are no longer made. NULL is everything else: the first questions, and those written by staff.
ALTER TABLE questions ADD COLUMN source text CHECK (source IN ('built-in', 'built-in-old'));

-- The order topics are taught in.
ALTER TABLE topics ADD COLUMN position int NOT NULL DEFAULT 0;

ALTER TABLE quiz_attempts ADD COLUMN length int NOT NULL DEFAULT 5 CHECK (length BETWEEN 1 AND 60);
-- For a quiz on a whole subject: the classes its questions come from. Its topic is a stand-in called mix.<subject>.
ALTER TABLE quiz_attempts ADD COLUMN levels text[];
CREATE INDEX quiz_attempts_user ON quiz_attempts (user_id);

-- Which questions each student has been shown, in a quiz or a practice exam.
CREATE TABLE question_seen (
  user_id uuid NOT NULL,
  question_id text NOT NULL REFERENCES questions (id),
  times int NOT NULL DEFAULT 1,
  last_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, question_id)
);
INSERT INTO question_seen (user_id, question_id, times, last_at)
  SELECT a.user_id, qa.question_id, count(*), max(qa.answered_at)
    FROM quiz_answers qa JOIN quiz_attempts a ON a.id = qa.attempt_id GROUP BY a.user_id, qa.question_id;

-- One row: a fingerprint of the built-in questions last loaded, so that a restart does no work when nothing changed.
CREATE TABLE quiz_bank_state (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  fingerprint text NOT NULL,
  loaded_at timestamptz NOT NULL DEFAULT now()
);
