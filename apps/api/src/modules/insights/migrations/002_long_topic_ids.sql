-- Topic ids from the curriculum can be longer than the first ones were.
ALTER TABLE focus_marks DROP CONSTRAINT focus_marks_topic_id_check;
ALTER TABLE focus_marks ADD CONSTRAINT focus_marks_topic_id_check CHECK (char_length(topic_id) BETWEEN 1 AND 100);
