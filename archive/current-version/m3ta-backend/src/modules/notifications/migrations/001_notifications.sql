-- Notifications module: Mobile push notification tokens and dispatch logs.
-- Stores device push tokens for Android (FCM), iOS (APNs), and Web Push.
-- user_id references auth users without cross-module foreign keys.

CREATE TABLE mobile_push_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  device_token text NOT NULL UNIQUE,
  platform text NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
  device_name text,
  app_version text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX mobile_push_tokens_user ON mobile_push_tokens (user_id, is_active);

CREATE TABLE push_notification_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  category text NOT NULL CHECK (category IN ('streak_reminder', 'study_window', 'challenge', 'announcement', 'general')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  delivered_devices int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX push_notification_logs_user ON push_notification_logs (user_id, created_at DESC);
