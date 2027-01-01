-- Give each missing bond/dealer pair a reproducible inventory position.
-- Store the adjustment for a client BUY in bps, from -3 to +3 in 0.01 bp steps.
WITH inventory AS (
  SELECT d.id AS dealer_id, b.id AS bond_id,
         (mod(abs(hashtext(b.code || ':' || d.code)::bigint), 601) - 300) / 100.0 AS adjustment
  FROM dealers d CROSS JOIN bonds b
  WHERE b.code <> 'UST-10Y-2036'
)
INSERT INTO dealer_axes (dealer_id, bond_id, stance, inventory_fit_score,
                         inventory_adjustment_bps, description, source)
SELECT dealer_id, bond_id,
       CASE WHEN adjustment < 0 THEN 'WANTS_TO_SELL'
            WHEN adjustment > 0 THEN 'WANTS_TO_BUY' ELSE 'NEUTRAL' END,
       0.5 - adjustment * 0.15, adjustment,
       CASE WHEN adjustment < 0 THEN 'Dealer has inventory to sell'
            WHEN adjustment > 0 THEN 'Dealer wants to buy inventory' ELSE 'Neutral inventory' END,
       'SIMULATED_INVENTORY'
FROM inventory
ON CONFLICT (dealer_id, bond_id) DO NOTHING;
