-- Insights module (student dashboard and analytics). Everything else it shows is worked out from the quizzes
-- module's history, so the only thing it stores is what a student ticks off by hand.
-- user_id and topic_id belong to other modules and are deliberately not foreign keys.

CREATE TABLE focus_marks (
  user_id uuid NOT NULL,
  -- The student's own calendar day (in the time zone their browser reported).
  day date NOT NULL,
  topic_id text NOT NULL CHECK (char_length(topic_id) BETWEEN 1 AND 60),
  done boolean NOT NULL,
  -- When the student last ticked or un-ticked it: a quiz finished after this moment counts as newer.
  marked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day, topic_id)
);
