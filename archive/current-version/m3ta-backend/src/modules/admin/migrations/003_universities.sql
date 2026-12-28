-- Phase 6: Universities & Higher-Ed Institutional Partitioning
-- Admin module owns faculties, academic departments, and university campus memberships.
-- user_id references auth users without cross-module foreign keys.

CREATE TABLE university_faculties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  code text NOT NULL CHECK (char_length(code) BETWEEN 2 AND 20),
  dean_name text NOT NULL DEFAULT '' CHECK (char_length(dean_name) <= 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT university_faculties_school_code UNIQUE (school_id, code)
);
CREATE INDEX university_faculties_school ON university_faculties (school_id);

CREATE TABLE university_departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  faculty_id uuid NOT NULL REFERENCES university_faculties (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  code text NOT NULL CHECK (char_length(code) BETWEEN 2 AND 20),
  level_range text NOT NULL DEFAULT '100L-400L' CHECK (char_length(level_range) BETWEEN 2 AND 40),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT university_departments_school_code UNIQUE (school_id, code)
);
CREATE INDEX university_departments_faculty ON university_departments (faculty_id);
CREATE INDEX university_departments_school ON university_departments (school_id);

CREATE TABLE department_members (
  user_id uuid PRIMARY KEY,
  school_id uuid NOT NULL REFERENCES schools (id) ON DELETE CASCADE,
  faculty_id uuid NOT NULL REFERENCES university_faculties (id) ON DELETE CASCADE,
  department_id uuid NOT NULL REFERENCES university_departments (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('student', 'lecturer', 'hod')),
  academic_level text CHECK (academic_level IS NULL OR char_length(academic_level) BETWEEN 2 AND 20),
  matric_number text CHECK (matric_number IS NULL OR char_length(matric_number) BETWEEN 3 AND 40),
  added_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX department_members_dept ON department_members (department_id, role);
CREATE INDEX department_members_school ON department_members (school_id, role);
