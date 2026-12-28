-- Uploads module: file uploads, PDF summaries, and handwritten math confirmation & solving.
-- user_id references auth users without a cross-module foreign key.

CREATE TABLE uploaded_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 255),
  mime_type text NOT NULL CHECK (mime_type IN ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')),
  file_size int NOT NULL CHECK (file_size > 0 AND file_size <= 10485760),
  file_data text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('pdf_summary', 'handwritten_math', 'general')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX uploaded_files_user ON uploaded_files (user_id, created_at DESC);

CREATE TABLE math_transcriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL REFERENCES uploaded_files (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  detected_math text NOT NULL,
  confidence_percent int NOT NULL DEFAULT 90,
  student_confirmed_math text,
  status text NOT NULL DEFAULT 'pending_confirmation' CHECK (status IN ('pending_confirmation', 'confirmed', 'solved')),
  solution text,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  solved_at timestamptz
);
CREATE INDEX math_transcriptions_user ON math_transcriptions (user_id, status);

CREATE TABLE pdf_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL REFERENCES uploaded_files (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  title text NOT NULL,
  summary text NOT NULL,
  key_points jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pdf_summaries_file ON pdf_summaries (file_id);
