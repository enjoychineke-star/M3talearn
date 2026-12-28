-- Phase 6: Faculty Research & University Courseware Repositories
-- Classes module owns departmental lecture repositories, past exam archives, and faculty reading packs.
-- institution_id, department_id, and author_id have no cross-module foreign keys.

CREATE TABLE courseware_repositories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid NOT NULL,
  department_id uuid,
  course_code text NOT NULL CHECK (char_length(course_code) BETWEEN 2 AND 40),
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  academic_level text NOT NULL DEFAULT '100L' CHECK (char_length(academic_level) BETWEEN 2 AND 20),
  author_id uuid NOT NULL,
  author_name text NOT NULL CHECK (char_length(author_name) BETWEEN 1 AND 120),
  syllabus_outline jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT courseware_repo_inst_code UNIQUE (institution_id, course_code)
);
CREATE INDEX courseware_repositories_inst ON courseware_repositories (institution_id, academic_level);
CREATE INDEX courseware_repositories_dept ON courseware_repositories (department_id);

CREATE TABLE courseware_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  repository_id uuid NOT NULL REFERENCES courseware_repositories (id) ON DELETE CASCADE,
  resource_type text NOT NULL CHECK (resource_type IN ('lecture_note', 'past_exam', 'research_paper', 'flashcard_deck', 'problem_set')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
  content_summary text NOT NULL DEFAULT '' CHECK (char_length(content_summary) <= 4000),
  file_url text NOT NULL DEFAULT '' CHECK (char_length(file_url) <= 500),
  semester text NOT NULL DEFAULT 'Harmattan' CHECK (semester IN ('Harmattan', 'Rain', 'First', 'Second', 'Summer')),
  academic_year text NOT NULL DEFAULT '2025/2026' CHECK (char_length(academic_year) BETWEEN 4 AND 20),
  downloads_count int NOT NULL DEFAULT 0 CHECK (downloads_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX courseware_resources_repo ON courseware_resources (repository_id, resource_type);
