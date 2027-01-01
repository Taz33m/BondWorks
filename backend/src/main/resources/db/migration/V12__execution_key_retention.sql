CREATE INDEX idx_completed_key_expiry ON idempotency_keys (expires_at, id)
    WHERE status = 'COMPLETED';
