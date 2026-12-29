-- Community module tables. Every *_id of a person is an auth-module user id, deliberately not a foreign key.
-- Names are never stored here: they are read from the account, and only the first name is ever sent out.

CREATE TABLE community_members (
  user_id uuid PRIMARY KEY,
  -- When they agreed to the rules. Nobody writes before that.
  agreed_at timestamptz,
  muted_until timestamptz
);

-- visible: everyone sees it. held: never published, waiting for an admin. hidden: taken down by reports until an admin decides.
-- removed: an admin took it down. deleted: its author did.
CREATE TABLE community_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigserial NOT NULL UNIQUE,
  author_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('question', 'note', 'deck', 'challenge')),
  subject text NOT NULL,
  level text CHECK (level IN ('jss1', 'jss2', 'jss3', 'ss1', 'ss2', 'ss3')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 8000),
  -- deck: the cards as they were when shared.
  cards jsonb,
  -- challenge: a quiz the author really finished.
  topic_id text,
  correct int,
  total int,
  accepted_answer uuid,
  status text NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'held', 'hidden', 'removed', 'deleted')),
  -- An admin has looked and kept it: reports no longer hide it by themselves.
  reviewed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  status_at timestamptz NOT NULL,
  CHECK ((kind = 'deck') = (cards IS NOT NULL)),
  CHECK ((kind = 'challenge') = (topic_id IS NOT NULL AND correct IS NOT NULL AND total IS NOT NULL))
);
CREATE INDEX community_posts_feed ON community_posts (seq DESC) WHERE status = 'visible';
CREATE INDEX community_posts_author ON community_posts (author_id, seq DESC);

CREATE TABLE community_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES community_posts (id) ON DELETE CASCADE,
  author_id uuid NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 3000),
  status text NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'held', 'hidden', 'removed', 'deleted')),
  reviewed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  status_at timestamptz NOT NULL
);
CREATE INDEX community_answers_post ON community_answers (post_id, created_at);
CREATE INDEX community_answers_author ON community_answers (author_id, created_at);

-- "This helped me". target_id is a post or an answer.
CREATE TABLE community_votes (
  user_id uuid NOT NULL,
  target_id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (target_id, user_id)
);

CREATE TABLE community_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Null when the site itself held the text back.
  reporter_id uuid,
  target_type text NOT NULL CHECK (target_type IN ('post', 'answer')),
  target_id uuid NOT NULL,
  reason text NOT NULL CHECK (reason IN ('unsafe', 'rude', 'personal', 'spam')),
  detail text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 500),
  created_at timestamptz NOT NULL,
  closed_at timestamptz,
  UNIQUE (reporter_id, target_id)
);
CREATE INDEX community_reports_open ON community_reports (created_at) WHERE closed_at IS NULL;

CREATE TABLE community_blocks (
  user_id uuid NOT NULL,
  blocked_id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, blocked_id),
  CHECK (user_id <> blocked_id)
);

-- Someone taking a challenge. The score is read from the quizzes module, never sent by the browser.
CREATE TABLE community_tries (
  post_id uuid NOT NULL REFERENCES community_posts (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  quiz_id uuid NOT NULL,
  started_at timestamptz NOT NULL,
  PRIMARY KEY (post_id, user_id)
);
