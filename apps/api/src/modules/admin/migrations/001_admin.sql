-- Admin module tables: schools, who belongs to them, what they pay, announcements and the audit trail.
-- user_id / created_by / subscriber_id are auth-module user ids, deliberately not foreign keys.

CREATE TABLE schools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  city text NOT NULL DEFAULT '' CHECK (char_length(city) <= 80),
  country text NOT NULL DEFAULT '' CHECK (char_length(country) <= 80),
  plan text NOT NULL DEFAULT 'school' CHECK (plan IN ('free', 'pro', 'school', 'campus')),
  status text NOT NULL DEFAULT 'trial' CHECK (status IN ('active', 'trial', 'suspended')),
  seats int NOT NULL DEFAULT 0 CHECK (seats >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX schools_name_key ON schools (lower(name));

-- A person belongs to at most one school. `role` is copied from the account when they are added (roles never change).
CREATE TABLE school_members (
  user_id uuid PRIMARY KEY,
  school_id uuid NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('teacher', 'student')),
  grade text CHECK (grade IS NULL OR char_length(grade) BETWEEN 1 AND 40),
  added_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX school_members_school ON school_members (school_id, role);

-- Amounts are per month, in the smallest currency unit. One live subscription per subscriber.
CREATE TABLE subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscriber_type text NOT NULL CHECK (subscriber_type IN ('school', 'student')),
  subscriber_id uuid NOT NULL,
  plan text NOT NULL CHECK (plan IN ('pro', 'school', 'campus')),
  seats int NOT NULL DEFAULT 1 CHECK (seats >= 1),
  amount_cents bigint NOT NULL CHECK (amount_cents >= 0),
  status text NOT NULL CHECK (status IN ('active', 'trialing', 'past_due', 'canceled')),
  started_at timestamptz NOT NULL DEFAULT now(),
  renews_at timestamptz,
  canceled_at timestamptz,
  CONSTRAINT subscriptions_canceled_has_date CHECK ((status = 'canceled') = (canceled_at IS NOT NULL))
);
CREATE UNIQUE INDEX subscriptions_one_live ON subscriptions (subscriber_type, subscriber_id) WHERE status <> 'canceled';
CREATE INDEX subscriptions_status ON subscriptions (status);

CREATE TABLE announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 80),
  body text NOT NULL CHECK (char_length(body) BETWEEN 10 AND 600),
  audience text NOT NULL CHECK (audience IN ('everyone', 'teachers', 'students', 'school')),
  school_id uuid REFERENCES schools (id) ON DELETE CASCADE,
  level text NOT NULL CHECK (level IN ('info', 'important')),
  status text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'withdrawn')),
  created_by uuid NOT NULL,
  created_by_name text NOT NULL,
  reach int NOT NULL DEFAULT 0 CHECK (reach >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  CONSTRAINT announcements_school_audience CHECK ((audience = 'school') = (school_id IS NOT NULL))
);
CREATE INDEX announcements_live ON announcements (created_at DESC) WHERE status = 'live';

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid NOT NULL,
  actor_name text NOT NULL,
  action text NOT NULL CHECK (char_length(action) <= 300)
);
CREATE INDEX audit_log_at ON audit_log (at DESC);
