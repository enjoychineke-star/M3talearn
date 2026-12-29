-- Decks made from a syllabus topic, and one deck for each student made from the questions they got wrong.
ALTER TABLE flashcard_decks
  ADD COLUMN topic_id text CHECK (char_length(topic_id) <= 100),
  ADD COLUMN from_mistakes boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX flashcard_decks_mistakes ON flashcard_decks (user_id) WHERE from_mistakes;

-- topic: built from the syllabus notes. mistake: built from a question the student got wrong.
ALTER TABLE flashcards DROP CONSTRAINT flashcards_origin_check;
ALTER TABLE flashcards ADD CONSTRAINT flashcards_origin_check CHECK (origin IN ('ai', 'basic', 'you', 'topic', 'mistake'));
