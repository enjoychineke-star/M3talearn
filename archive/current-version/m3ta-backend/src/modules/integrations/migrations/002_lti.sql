-- Phase 6: LMS Interoperability (LTI 1.3 Advantage)
-- Supports Canvas, Moodle, Blackboard, and Sakai SSO launches and Assignment & Grade Services (AGS) passback.
-- institution_id and user_id have no cross-module foreign keys.

CREATE TABLE lti_platforms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL,
  platform_type text NOT NULL CHECK (platform_type IN ('canvas', 'moodle', 'blackboard', 'sakai')),
  issuer text NOT NULL CHECK (char_length(issuer) BETWEEN 4 AND 255),
  client_id text NOT NULL CHECK (char_length(client_id) BETWEEN 2 AND 120),
  deployment_id text NOT NULL CHECK (char_length(deployment_id) BETWEEN 1 AND 120),
  auth_login_url text NOT NULL CHECK (char_length(auth_login_url) BETWEEN 8 AND 500),
  auth_token_url text NOT NULL CHECK (char_length(auth_token_url) BETWEEN 8 AND 500),
  jwks_url text NOT NULL CHECK (char_length(jwks_url) BETWEEN 8 AND 500),
  shared_secret text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lti_platforms_issuer_client UNIQUE (issuer, client_id)
);
CREATE INDEX lti_platforms_institution ON lti_platforms (institution_id);

CREATE TABLE lti_grade_syncs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id uuid NOT NULL REFERENCES lti_platforms (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  course_code text NOT NULL CHECK (char_length(course_code) BETWEEN 2 AND 60),
  assignment_id text NOT NULL CHECK (char_length(assignment_id) BETWEEN 1 AND 120),
  score_given numeric(6,2) NOT NULL CHECK (score_given >= 0),
  score_maximum numeric(6,2) NOT NULL CHECK (score_maximum > 0),
  activity_progress text NOT NULL DEFAULT 'Completed' CHECK (activity_progress IN ('Initialized', 'Started', 'InProgress', 'Submitted', 'Completed')),
  grading_progress text NOT NULL DEFAULT 'FullyGraded' CHECK (grading_progress IN ('FullyGraded', 'Pending', 'PendingManual', 'Failed', 'NotReady')),
  synced_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lti_grade_syncs_platform_user ON lti_grade_syncs (platform_id, user_id, synced_at DESC);
