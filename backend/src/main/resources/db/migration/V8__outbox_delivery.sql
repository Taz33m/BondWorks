ALTER TABLE outbox_events ADD COLUMN next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE INDEX idx_outbox_retry ON outbox_events(next_attempt_at, created_at) WHERE status = 'NEW';
