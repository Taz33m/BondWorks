package com.bondworks.marketdata;

import com.bondworks.common.Numbers;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class MarketDataService {
  private final JdbcTemplate jdbc;

  public MarketDataService(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  public List<Map<String, Object>> prints(UUID bondId) {
    return jdbc.queryForList("""
        SELECT id, bond_id, price, quantity, side, printed_at, source
        FROM market_prints
        WHERE bond_id = ? AND printed_at <= statement_timestamp() AND created_at <= statement_timestamp()
          AND price > 0 AND quantity > 0
        ORDER BY printed_at DESC, id DESC
        LIMIT 50
        """, bondId);
  }

  public record Tape(BigDecimal recentPrice, Timestamp latestAt, BigDecimal vwap,
                     String window, long printCount, BigDecimal quantity) {}

  /** Use a single database snapshot for both benchmarks. A late backfill cannot enter an earlier trade. */
  public Tape benchmark(UUID bondId, Timestamp decisionTime) {
    return jdbc.queryForObject("""
        WITH eligible AS NOT MATERIALIZED (
          SELECT id, price, quantity, printed_at FROM market_prints
          WHERE bond_id = ? AND printed_at <= ? AND created_at <= ?
            AND price > 0 AND quantity > 0
        ), recent AS (
          SELECT * FROM eligible WHERE printed_at >= ?::timestamptz - interval '30 minutes'
        ), sample AS (
          SELECT * FROM recent
          UNION ALL
          (SELECT * FROM eligible WHERE NOT EXISTS (SELECT 1 FROM recent)
           ORDER BY printed_at DESC, id DESC LIMIT 10)
        )
        SELECT (SELECT price FROM sample ORDER BY printed_at DESC, id DESC LIMIT 1) AS latest,
               max(printed_at) AS latest_at, sum(price * quantity) AS notional,
               coalesce(sum(quantity), 0) AS volume, count(*) AS prints,
               CASE WHEN count(*) = 0 THEN 'NO_PRINTS'
                    WHEN EXISTS (SELECT 1 FROM recent) THEN 'LAST_30_MINUTES'
                    ELSE 'LAST_10_PRINTS' END AS window_name
        FROM sample
        """, (rs, row) -> {
          var quantity = rs.getBigDecimal("volume");
          var vwap = quantity.signum() == 0 ? null : Numbers.div(rs.getBigDecimal("notional"), quantity);
          return new Tape(rs.getBigDecimal("latest"), rs.getTimestamp("latest_at"), vwap,
              rs.getString("window_name"), rs.getLong("prints"), quantity);
        }, bondId, decisionTime, decisionTime, decisionTime);
  }
}
