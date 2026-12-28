-- Tutor module: conversations (the server owns the memory), what the tutor has cost, and one-answer-at-a-time leases.
-- user_id belongs to the auth module and is not a foreign key.

CREATE TABLE tutor_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  -- The id the browser made up (32 hex). Only meaningful together with user_id, so nobody can read another's chat.
  client_id text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (user_id, client_id)
);
CREATE INDEX tutor_conversations_updated ON tutor_conversations (updated_at);

CREATE TABLE tutor_messages (
  id bigserial PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES tutor_conversations (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('student', 'tutor')),
  -- Student: what they typed. Tutor: the answer as plain text.
  body text NOT NULL,
  -- Tutor only: the approach used and the topic taught, so "I don't understand" can pick a new approach.
  kind text,
  topic text,
  created_at timestamptz NOT NULL
);
CREATE INDEX tutor_messages_conversation ON tutor_messages (conversation_id, id);

-- Tokens spent per UTC day. scope is 'global' or 'user:<id>'. Reserved before a call, settled after it.
CREATE TABLE tutor_usage (
  day date NOT NULL,
  scope text NOT NULL,
  tokens bigint NOT NULL DEFAULT 0,
  requests int NOT NULL DEFAULT 0,
  PRIMARY KEY (day, scope)
);

-- At most one answer being written per student at a time. A lease that is not released (a crash) expires on its own.
CREATE TABLE tutor_leases (
  user_id uuid PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
