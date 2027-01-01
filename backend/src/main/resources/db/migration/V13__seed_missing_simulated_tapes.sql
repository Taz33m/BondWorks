-- Seed only the original demo instruments without prints. An existing tape,
-- including any locally imported history, must never be mixed with this fixture.
WITH missing AS (
  SELECT b.id, b.mid_price, i AS seed,
         CASE b.sector WHEN 'Treasury' THEN 1.5 WHEN 'High Yield' THEN 9
              WHEN 'Municipal' THEN 6 ELSE 4 END AS scale_bps,
         CASE b.sector WHEN 'Treasury' THEN 2 WHEN 'High Yield' THEN 9
              WHEN 'Municipal' THEN 12 ELSE 5 END AS spacing_minutes
  FROM generate_series(1, 25) AS i
  JOIN bonds b ON b.id = ('aaaaaaaa-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid
  WHERE NOT EXISTS (SELECT 1 FROM market_prints p WHERE p.bond_id = b.id)
), observations AS (
  SELECT id, mid_price, scale_bps, seed, n,
         (seed + n) % 2 = 0 AS buyer,
         1 + seed % 3 + n * spacing_minutes AS age_minutes
  FROM missing CROSS JOIN generate_series(0, 11) AS n
)
INSERT INTO market_prints (bond_id, price, quantity, side, printed_at, source, venue_label)
SELECT id,
       round(mid_price * (1 + (CASE WHEN buyer THEN 1 ELSE -1 END) *
             scale_bps * (0.4 + ((seed * 7 + n * 11) % 13) / 10.0) / 10000), 6),
       250000 * (1 + (seed * 11 + n * 7) % 12),
       CASE WHEN buyer THEN 'BUY' ELSE 'SELL' END,
       statement_timestamp() - age_minutes * interval '1 minute',
       'SIM_MODEL', 'BondWorks simulated tape'
FROM observations;
