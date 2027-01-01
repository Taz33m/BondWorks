-- Historic trades have no exact quote snapshot. Do not infer eligibility from
-- current quote statuses or reconstruct a historical mid from today's bond.
CREATE TABLE execution_evidence (
  trade_id UUID PRIMARY KEY REFERENCES trades(id),
  document JSONB NOT NULL CHECK (jsonb_typeof(document->'quotes') = 'array'
    AND jsonb_array_length(document->'quotes') > 0)
);
