-- The course a junior student dreams of and why, and an SS 3 student's exam dates and JAMB target.
ALTER TABLE guidance_profiles
  ADD COLUMN dream text,
  ADD COLUMN goal text NOT NULL DEFAULT '' CHECK (char_length(goal) <= 200),
  ADD COLUMN waec_on date,
  ADD COLUMN jamb_on date,
  ADD COLUMN jamb_target smallint CHECK (jamb_target BETWEEN 100 AND 400);
