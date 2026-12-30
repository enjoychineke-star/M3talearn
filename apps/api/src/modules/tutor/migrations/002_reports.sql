-- Answers a student said were wrong or not right for them. The words are copied, because chats are deleted after 30 days.
CREATE TABLE tutor_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  message_id bigint NOT NULL,
  reason text NOT NULL CHECK (reason IN ('wrong', 'unsafe', 'other')),
  detail text NOT NULL DEFAULT '',
  question text NOT NULL,
  answer text NOT NULL,
  created_at timestamptz NOT NULL,
  closed_at timestamptz,
  UNIQUE (user_id, message_id)
);
CREATE INDEX tutor_reports_open ON tutor_reports (created_at) WHERE closed_at IS NULL;
