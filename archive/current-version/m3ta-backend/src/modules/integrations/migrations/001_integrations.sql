-- Integrations module: connects third-party productivity, storage, and virtual classroom tools.
-- Supported providers: Google Drive, Google Calendar, Zoom, Microsoft Teams, Notion, GitHub, Dropbox, OneDrive.
-- user_id references auth users without cross-module foreign keys.

CREATE TABLE integrations_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('google_drive', 'google_calendar', 'zoom', 'microsoft_teams', 'notion', 'github', 'dropbox', 'onedrive')),
  account_email text NOT NULL CHECK (char_length(account_email) BETWEEN 3 AND 150),
  account_name text NOT NULL CHECK (char_length(account_name) BETWEEN 1 AND 150),
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'disconnected', 'expired')),
  scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT integrations_user_provider UNIQUE (user_id, provider)
);

CREATE INDEX integrations_accounts_user ON integrations_accounts (user_id);

CREATE TABLE integrations_sync_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('google_drive', 'google_calendar', 'zoom', 'microsoft_teams', 'notion', 'github', 'dropbox', 'onedrive')),
  action text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 100),
  status text NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'failed', 'in_progress')),
  items_synced int NOT NULL DEFAULT 0 CHECK (items_synced >= 0),
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX integrations_sync_logs_user ON integrations_sync_logs (user_id, created_at DESC);
