-- Assessment module: student onboarding & diagnostic assessment form.
-- Stores baseline biodata, academic history, topic proficiencies (best, good, difficult),
-- career interests, study habits, cultural/social history, and goal evaluations.
-- user_id references auth users without cross-module foreign keys.

CREATE TABLE assessment_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  student_name text NOT NULL CHECK (char_length(student_name) BETWEEN 1 AND 120),
  age int CHECK (age BETWEEN 5 AND 99),
  religion text,
  address text,
  grade_level text NOT NULL CHECK (char_length(grade_level) BETWEEN 1 AND 30),
  past_results_available boolean NOT NULL DEFAULT false,
  best_subjects_order jsonb NOT NULL DEFAULT '[]'::jsonb,
  career_interest text NOT NULL CHECK (char_length(career_interest) BETWEEN 1 AND 150),
  has_personal_timetable boolean NOT NULL DEFAULT false,
  study_duration_minutes int NOT NULL DEFAULT 60 CHECK (study_duration_minutes BETWEEN 15 AND 480),
  preferred_study_period text NOT NULL DEFAULT 'evening' CHECK (preferred_study_period IN ('morning', 'afternoon', 'evening', 'night')),
  family_values text,
  friendship_values text,
  hobbies text,
  talents text,
  home_chores text,
  cultural_books text,
  goals_evaluation text,
  assessment_summary text,
  plan_goal_setting text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX assessment_submissions_user ON assessment_submissions (user_id, created_at DESC);

CREATE TABLE assessment_topic_ratings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES assessment_submissions (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 60),
  topic_id text NOT NULL CHECK (char_length(topic_id) BETWEEN 1 AND 120),
  topic_name text NOT NULL CHECK (char_length(topic_name) BETWEEN 1 AND 120),
  rating text NOT NULL CHECK (rating IN ('best', 'good', 'difficult')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX assessment_topic_ratings_user ON assessment_topic_ratings (user_id, rating);
CREATE INDEX assessment_topic_ratings_submission ON assessment_topic_ratings (submission_id);
