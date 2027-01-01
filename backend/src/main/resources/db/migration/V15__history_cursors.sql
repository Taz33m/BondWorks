-- Match both parts of the keyset ordering, including simultaneous records.
CREATE INDEX idx_rfqs_created_id ON rfqs (created_at DESC, id DESC);
CREATE INDEX idx_trades_executed_id ON trades (executed_at DESC, id DESC);
