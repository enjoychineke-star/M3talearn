-- Subject averages used to start from an assumed 70, so a student's first quiz was blended with a mark they never got.
-- Work every average out again from the quizzes themselves: the first sets it, then each counts for 1/n, never less than 1/4.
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
     WHERE a.status = 'done' AND a.percent IS NOT NULL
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
    UPDATE student_subjects SET score = avg_score, updated_at = now() WHERE user_id = r.user_id AND subject = r.subject;
    previous_user := r.user_id;
    previous_subject := r.subject;
  END LOOP;
END $$;
