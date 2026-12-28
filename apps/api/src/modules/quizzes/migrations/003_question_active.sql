-- A question that turns out to be wrong can be taken out of use without deleting it: answers already given still point at it.
ALTER TABLE questions ADD COLUMN active boolean NOT NULL DEFAULT true;
