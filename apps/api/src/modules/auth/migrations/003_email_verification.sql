-- When a person showed that they can read mail sent to their address. NULL until then.
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
-- Everyone who already has an account keeps using it.
UPDATE users SET email_verified_at = created_at;

-- The latest code sent to each person. Only a keyed hash is stored, and a code stops working after a few wrong tries.
CREATE TABLE email_codes (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  code_hash bytea NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  sent_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
