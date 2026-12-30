-- Two more papers: a WAEC objective paper in one subject (SS 3), and the Path Finder for choosing a stream (JSS 3).
ALTER TABLE exam_papers DROP CONSTRAINT exam_papers_kind_check;
ALTER TABLE exam_papers ADD CONSTRAINT exam_papers_kind_check CHECK (kind IN ('full', 'short', 'waec', 'path'));
