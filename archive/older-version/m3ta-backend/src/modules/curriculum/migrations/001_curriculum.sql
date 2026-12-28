-- Curriculum module: what is taught, by subject and school level. It is reference data: the catalogue lives in
-- src/modules/curriculum/data.ts and is synced into these tables when the server starts.

CREATE TABLE curriculum_subjects (
  id text PRIMARY KEY,
  name text NOT NULL,
  note text,
  position int NOT NULL
);

CREATE TABLE curriculum_topics (
  -- Stable, readable key: subject.level.slug (for example "mathematics.ss1.surds"). Other modules may store it.
  id text PRIMARY KEY,
  subject_id text NOT NULL REFERENCES curriculum_subjects (id),
  level text NOT NULL CHECK (level IN ('jss1', 'jss2', 'jss3', 'ss1', 'ss2', 'ss3')),
  slug text NOT NULL,
  name text NOT NULL,
  position int NOT NULL,
  -- A topic removed from the catalogue is retired, never deleted, so anything that points at it keeps working.
  active boolean NOT NULL DEFAULT true,
  UNIQUE (subject_id, level, slug)
);
CREATE INDEX curriculum_topics_lookup ON curriculum_topics (subject_id, level, position);
