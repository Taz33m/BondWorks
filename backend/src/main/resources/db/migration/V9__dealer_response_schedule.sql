-- Only responding dealers get a due time. The response and its removal from
-- the schedule commit together, so recovery can safely race a local timer.
ALTER TABLE rfq_dealers ADD COLUMN response_due_at TIMESTAMPTZ;
CREATE INDEX idx_pending_dealer_response ON rfq_dealers(response_due_at)
    WHERE response_due_at IS NOT NULL;
