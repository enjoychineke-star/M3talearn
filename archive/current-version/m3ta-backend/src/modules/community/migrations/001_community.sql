-- Community module: social learning for students (follow friends, share notes,
-- share flashcards, compete in challenges, comment, discuss, and ask questions).
-- user_id and peer ids reference auth users without cross-module foreign keys.

CREATE TABLE community_follows (
  follower_id uuid NOT NULL,
  following_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, following_id),
  CONSTRAINT no_self_follow CHECK (follower_id <> following_id)
);
CREATE INDEX community_follows_following ON community_follows (following_id);

CREATE TABLE community_shared_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  user_name text NOT NULL CHECK (char_length(user_name) BETWEEN 1 AND 120),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 50000),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 60),
  likes int NOT NULL DEFAULT 0 CHECK (likes >= 0),
  clones int NOT NULL DEFAULT 0 CHECK (clones >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX community_shared_notes_subject ON community_shared_notes (subject, created_at DESC);
CREATE INDEX community_shared_notes_user ON community_shared_notes (user_id);

CREATE TABLE community_shared_decks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  user_name text NOT NULL CHECK (char_length(user_name) BETWEEN 1 AND 120),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 60),
  card_count int NOT NULL CHECK (card_count > 0 AND card_count <= 500),
  cards jsonb NOT NULL,
  likes int NOT NULL DEFAULT 0 CHECK (likes >= 0),
  clones int NOT NULL DEFAULT 0 CHECK (clones >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX community_shared_decks_subject ON community_shared_decks (subject, created_at DESC);
CREATE INDEX community_shared_decks_user ON community_shared_decks (user_id);

CREATE TABLE community_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  user_name text NOT NULL CHECK (char_length(user_name) BETWEEN 1 AND 120),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 60),
  title text NOT NULL CHECK (char_length(title) BETWEEN 5 AND 200),
  content text NOT NULL CHECK (char_length(content) BETWEEN 10 AND 5000),
  upvotes int NOT NULL DEFAULT 0 CHECK (upvotes >= 0),
  answers_count int NOT NULL DEFAULT 0 CHECK (answers_count >= 0),
  resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX community_questions_subject ON community_questions (subject, created_at DESC);
CREATE INDEX community_questions_user ON community_questions (user_id);

CREATE TABLE community_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES community_questions (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  user_name text NOT NULL CHECK (char_length(user_name) BETWEEN 1 AND 120),
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 5000),
  upvotes int NOT NULL DEFAULT 0 CHECK (upvotes >= 0),
  accepted boolean NOT NULL DEFAULT false,
  is_ai_tutor boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX community_answers_question ON community_answers (question_id, created_at ASC);

CREATE TABLE community_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  user_name text NOT NULL CHECK (char_length(user_name) BETWEEN 1 AND 120),
  target_type text NOT NULL CHECK (target_type IN ('note', 'deck', 'question')),
  target_id uuid NOT NULL,
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX community_comments_target ON community_comments (target_type, target_id, created_at ASC);

CREATE TABLE community_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challenger_id uuid NOT NULL,
  challenger_name text NOT NULL CHECK (char_length(challenger_name) BETWEEN 1 AND 120),
  challenged_id uuid NOT NULL,
  challenged_name text NOT NULL CHECK (char_length(challenged_name) BETWEEN 1 AND 120),
  topic_id text NOT NULL,
  topic_name text NOT NULL,
  challenger_score int NOT NULL CHECK (challenger_score BETWEEN 0 AND 100),
  challenged_score int CHECK (challenged_score IS NULL OR challenged_score BETWEEN 0 AND 100),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX community_challenges_users ON community_challenges (challenger_id, challenged_id);
