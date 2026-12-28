-- Voice tutoring module: parental consent management and voice session metering.
-- Recording children's audio strictly requires parental/guardian consent under NDPR and COPPA.
-- student_id references auth users without a cross-module foreign key.

CREATE TABLE audio_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL UNIQUE,
  consented_by_parent_name text NOT NULL CHECK (char_length(consented_by_parent_name) BETWEEN 2 AND 120),
  parent_email text NOT NULL,
  consent_relationship text NOT NULL CHECK (consent_relationship IN ('parent', 'guardian', 'adult_student')),
  consented boolean NOT NULL DEFAULT true,
  consent_ip text NOT NULL DEFAULT '',
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX audio_consents_student ON audio_consents (student_id);

CREATE TABLE voice_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL,
  duration_seconds int NOT NULL DEFAULT 0,
  tokens_used int NOT NULL DEFAULT 0,
  topic_id text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'timed_out')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
CREATE INDEX voice_sessions_student ON voice_sessions (student_id, started_at DESC);
