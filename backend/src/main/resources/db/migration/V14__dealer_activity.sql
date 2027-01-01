-- Count a response once per invitation, even if a historical import contains
-- several price updates. A win belongs to the quote that was actually executed.
CREATE VIEW dealer_activity AS
WITH invitations AS (
  SELECT dealer_id, rfq_id FROM rfq_dealers
  UNION
  SELECT dealer_id, rfq_id FROM quotes
), activity AS (
  SELECT d.code AS dealer, i.rfq_id, q.id AS quote_id, t.id AS trade_id,
         q.spread_bps, q.latency_ms,
         EXTRACT(EPOCH FROM (q.received_at - r.created_at)) * 1000 AS elapsed_ms
  FROM dealers d
  LEFT JOIN invitations i ON i.dealer_id = d.id
  LEFT JOIN rfqs r ON r.id = i.rfq_id
  LEFT JOIN quotes q ON q.dealer_id = d.id AND q.rfq_id = i.rfq_id
  LEFT JOIN trades t ON t.quote_id = q.id
), stats AS (
  SELECT dealer,
         COUNT(DISTINCT rfq_id) AS rfqs,
         COUNT(DISTINCT rfq_id) FILTER (WHERE quote_id IS NOT NULL) AS responses,
         COUNT(quote_id) AS quotes,
         COUNT(trade_id) AS wins,
         ROUND(AVG(spread_bps), 1) AS avg_spread_bps,
         SUM(latency_ms) AS total_latency_ms,
         ROUND(AVG(latency_ms)) AS avg_latency_ms,
         MIN(latency_ms) AS min_latency_ms,
         MAX(latency_ms) AS max_latency_ms,
         ROUND(AVG(elapsed_ms)) AS avg_observed_latency_ms,
         ROUND(percentile_disc(0.95) WITHIN GROUP (ORDER BY elapsed_ms)) AS p95_observed_latency_ms
  FROM activity
  GROUP BY dealer
)
SELECT *,
       COALESCE(ROUND(100.0 * wins / NULLIF(quotes, 0), 1), 0) AS win_rate,
       ROUND(100.0 * responses / NULLIF(rfqs, 0), 1) AS response_rate
FROM stats;
