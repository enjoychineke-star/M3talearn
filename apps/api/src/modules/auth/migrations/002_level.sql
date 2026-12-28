-- The class a student is in. NULL for teachers and admins, and for students who have not chosen yet.
ALTER TABLE users ADD COLUMN level text CHECK (level IN ('jss1', 'jss2', 'jss3', 'ss1', 'ss2', 'ss3'));
