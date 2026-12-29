-- online: kept in step with what was paid through the payments module. manual: entered by an operator.
ALTER TABLE subscriptions ADD COLUMN source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'online'));
