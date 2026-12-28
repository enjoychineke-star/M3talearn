-- Security enhancements: refresh token rotation, email verification, and security audit logs.
-- Owned exclusively by the auth module.

CREATE TABLE auth_refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  family_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  replaced_by_hash bytea,
  ip text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX auth_refresh_tokens_user ON auth_refresh_tokens (user_id);
CREATE INDEX auth_refresh_tokens_family ON auth_refresh_tokens (family_id);
CREATE INDEX auth_refresh_tokens_expiry ON auth_refresh_tokens (expires_at);

CREATE TABLE email_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  email text NOT NULL,
  code_hash bytea NOT NULL,
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX email_verifications_user ON email_verifications (user_id);
CREATE INDEX email_verifications_token ON email_verifications (token_hash);

CREATE TABLE auth_security_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  event text NOT NULL CHECK (event IN (
    'login_success',
    'login_failed',
    'logout',
    'token_issued',
    'token_refreshed',
    'token_revoked',
    'password_changed',
    'email_verified',
    'email_verification_sent',
    'mfa_enabled',
    'mfa_disabled',
    'rbac_denied',
    'rate_limited'
  )),
  severity text NOT NULL CHECK (severity IN ('info', 'warn', 'alert')),
  ip text NOT NULL,
  user_agent text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX auth_security_logs_user ON auth_security_logs (user_id, created_at DESC);
CREATE INDEX auth_security_logs_event ON auth_security_logs (event, created_at DESC);
