-- Flashcards module: decks, cards with their spaced-repetition state, the log of answers, and the daily AI spend.
-- user_id is an auth user id and note_id a notes id; neither is a foreign key (a deck outlives its note on purpose).

CREATE TABLE flashcard_decks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  -- The note this deck was made from; null for a deck made by hand. May point at a note that was deleted later.
  note_id uuid,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE INDEX flashcard_decks_by_user ON flashcard_decks (user_id, updated_at DESC);

CREATE TABLE flashcards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Keeps the order cards were made in.
  seq bigserial NOT NULL,
  deck_id uuid NOT NULL REFERENCES flashcard_decks (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  front text NOT NULL CHECK (char_length(front) BETWEEN 1 AND 300),
  back text NOT NULL CHECK (char_length(back) BETWEEN 1 AND 600),
  -- The sentence in the note that this card is based on (checked against the note when the card was made).
  quote text CHECK (quote IS NULL OR char_length(quote) <= 400),
  -- ai: written by the model and verified against the note. basic: built from the note's own sentences. you: written by hand.
  origin text NOT NULL CHECK (origin IN ('ai', 'basic', 'you')),
  -- The front, normalised, so the same question is not added to a deck twice.
  front_key text NOT NULL,
  reps int NOT NULL DEFAULT 0,
  interval_days int NOT NULL DEFAULT 0,
  ease numeric(3, 2) NOT NULL DEFAULT 2.5,
  lapses int NOT NULL DEFAULT 0,
  -- Null until the first answer: a new card has never been scheduled.
  due_at timestamptz,
  last_reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (deck_id, front_key)
);
CREATE INDEX flashcards_due ON flashcards (deck_id, due_at) WHERE due_at IS NOT NULL;
CREATE INDEX flashcards_new ON flashcards (deck_id, seq) WHERE due_at IS NULL;

CREATE TABLE flashcard_reviews (
  id bigserial PRIMARY KEY,
  card_id uuid NOT NULL REFERENCES flashcards (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  rating text NOT NULL CHECK (rating IN ('again', 'hard', 'good', 'easy')),
  interval_days int NOT NULL,
  reviewed_at timestamptz NOT NULL
);
CREATE INDEX flashcard_reviews_by_user ON flashcard_reviews (user_id, reviewed_at DESC);

CREATE TABLE flashcards_usage (
  day date NOT NULL,
  scope text NOT NULL,
  tokens bigint NOT NULL DEFAULT 0,
  requests int NOT NULL DEFAULT 0,
  PRIMARY KEY (day, scope)
);
