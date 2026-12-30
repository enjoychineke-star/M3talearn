-- Junior classes study Physics, Chemistry and Biology as Basic Science, Literature inside English, and Government inside
-- Civic Education. Results are filed by subject, so what junior students have done so far moves with the topics.
CREATE TEMP TABLE moved (old text, now text, prefix text) ON COMMIT DROP;
INSERT INTO moved VALUES
  ('Physics', 'Basic Science', 'physics'), ('Chemistry', 'Basic Science', 'chemistry'), ('Biology', 'Basic Science', 'biology'),
  ('Literature in English', 'English Language', 'literature'), ('Government', 'Civic Education', 'government');

UPDATE topics t SET subject = m.now FROM moved m WHERE split_part(t.id, '.', 1) = m.prefix AND t.id LIKE m.prefix || '.jss%';

-- Quizzes on a whole subject, taken by a junior class.
INSERT INTO topics (id, name, subject)
  SELECT DISTINCT 'mix.' || replace(lower(m.now), ' ', '-'), m.now || ': mixed topics', m.now
    FROM moved m JOIN quiz_attempts a ON a.topic_id = 'mix.' || replace(lower(m.old), ' ', '-') AND a.levels <@ ARRAY['jss1', 'jss2', 'jss3']
  ON CONFLICT (id) DO NOTHING;
UPDATE quiz_attempts a SET topic_id = 'mix.' || replace(lower(m.now), ' ', '-')
  FROM moved m
 WHERE a.topic_id = 'mix.' || replace(lower(m.old), ' ', '-') AND a.levels <@ ARRAY['jss1', 'jss2', 'jss3'];

-- Work the averages of the subjects involved out again, the same way as 005.
DELETE FROM student_subjects s
 WHERE s.subject IN (SELECT old FROM moved)
   AND NOT EXISTS (SELECT 1 FROM quiz_attempts a JOIN topics t ON t.id = a.topic_id WHERE a.user_id = s.user_id AND a.status = 'done' AND t.subject = s.subject);
DO $$
DECLARE
  r record;
  previous_user uuid;
  previous_subject text;
  avg_score int;
  n int := 0;
BEGIN
  FOR r IN
    SELECT a.id, a.user_id, t.subject, a.percent
      FROM quiz_attempts a JOIN topics t ON t.id = a.topic_id
     WHERE a.status = 'done' AND a.percent IS NOT NULL AND t.subject IN (SELECT old FROM moved UNION SELECT now FROM moved)
     ORDER BY a.user_id, t.subject, a.finished_at, a.id
  LOOP
    IF previous_user IS DISTINCT FROM r.user_id OR previous_subject IS DISTINCT FROM r.subject THEN
      avg_score := NULL;
      n := 0;
    END IF;
    UPDATE quiz_attempts SET subject_before = avg_score WHERE id = r.id;
    avg_score := CASE WHEN avg_score IS NULL THEN r.percent ELSE round(avg_score * (1 - greatest(0.25, 1.0 / (n + 1))) + r.percent * greatest(0.25, 1.0 / (n + 1)))::int END;
    n := n + 1;
    UPDATE quiz_attempts SET subject_after = avg_score WHERE id = r.id;
    INSERT INTO student_subjects (user_id, subject, score) VALUES (r.user_id, r.subject, avg_score)
      ON CONFLICT (user_id, subject) DO UPDATE SET score = EXCLUDED.score, updated_at = now();
    previous_user := r.user_id;
    previous_subject := r.subject;
  END LOOP;
END $$;
