-- now() was shared by every event in a transaction. Recover known lifecycle
-- dependencies for old ties, using UUID only for otherwise indistinguishable rows.
ALTER TABLE audit_events ADD COLUMN event_order BIGINT;

WITH history AS (
  SELECT id, row_number() OVER (
    ORDER BY created_at, CASE event_type
      WHEN 'RFQ_CREATED' THEN 1
      WHEN 'RFQ_SENT_TO_DEALERS' THEN 2
      WHEN 'QUOTE_RECEIVED' THEN 3
      WHEN 'QUOTE_EXPIRED' THEN 4
      WHEN 'BEST_EXECUTION_RATIONALE_SUBMITTED' THEN 5
      WHEN 'QUOTE_EXECUTED' THEN 6
      WHEN 'TRADE_CREATED' THEN 7
      WHEN 'ANALYTICS_GENERATED' THEN 8
      ELSE 9
    END, id
  ) AS position
  FROM audit_events
)
UPDATE audit_events a SET event_order = h.position FROM history h WHERE a.id = h.id;

ALTER TABLE audit_events ALTER COLUMN event_order SET NOT NULL;
ALTER TABLE audit_events ALTER COLUMN event_order ADD GENERATED ALWAYS AS IDENTITY;
SELECT setval(pg_get_serial_sequence('audit_events', 'event_order'), COALESCE(MAX(event_order), 0) + 1, false)
FROM audit_events;
ALTER TABLE audit_events ADD UNIQUE (event_order);
ALTER TABLE audit_events ALTER COLUMN created_at SET DEFAULT clock_timestamp();
