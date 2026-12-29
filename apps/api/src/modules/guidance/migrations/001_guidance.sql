-- Guidance module: what a student enjoys, the stream they chose, and the courses they are thinking about.
CREATE TABLE guidance_profiles (
  user_id uuid PRIMARY KEY,
  -- { "build": 2, "words": 0, ... }: 0 no, 1 a little, 2 a lot.
  interests jsonb NOT NULL DEFAULT '{}',
  track text CHECK (track IN ('science', 'arts', 'commercial')),
  courses text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
