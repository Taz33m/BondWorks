-- Older seed trades have quotes but no invitation rows for the blotter.
INSERT INTO rfq_dealers (rfq_id, dealer_id, status)
SELECT DISTINCT rfq_id, dealer_id, 'SENT' FROM quotes
ON CONFLICT (rfq_id, dealer_id) DO NOTHING;

CREATE INDEX idx_active_rfqs_expiry ON rfqs(expires_at) WHERE status IN ('OPEN', 'QUOTING');
