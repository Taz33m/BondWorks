package com.bondworks.marketdata;

import com.bondworks.common.ApiException;
import com.bondworks.common.Numbers;
import com.fasterxml.jackson.databind.util.RawValue;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class MarketDataService {
  private final JdbcTemplate jdbc;

  public MarketDataService(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  public List<Map<String, Object>> prints(UUID bondId) {
    return jdbc.queryForList("""
        SELECT id, bond_id, price, quantity, side, printed_at, created_at, source
        FROM market_prints
        WHERE bond_id = ? AND printed_at <= statement_timestamp() AND created_at <= statement_timestamp()
          AND price > 0 AND quantity > 0
        ORDER BY printed_at DESC, id DESC
        LIMIT 50
        """, bondId);
  }

  public record Preview(UUID bond_id, Instant as_of, String tape_window, long tape_print_count,
                        BigDecimal tape_quantity, BigDecimal tape_vwap, BigDecimal recent_print_price,
                        Instant last_print_at, RawValue tape_prints) {}

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public Preview preview(UUID bondId) {
    var cutoffs = jdbc.queryForList("SELECT statement_timestamp() FROM bonds WHERE id = ?", Timestamp.class, bondId);
    if (cutoffs.isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "BOND_NOT_FOUND", "Bond not found");
    Timestamp cutoff = cutoffs.getFirst();
    Tape sample = benchmark(bondId, cutoff);
    return new Preview(bondId, cutoff.toInstant(), sample.window(), sample.printCount(), sample.quantity(),
        Numbers.scale(sample.vwap(), 6), sample.recentPrice(),
        sample.latestAt() == null ? null : sample.latestAt().toInstant(), sample.prints());
  }

  public record Tape(BigDecimal recentPrice, Timestamp latestAt, BigDecimal vwap,
                     String window, long printCount, BigDecimal quantity, RawValue prints) {}

  /** Use a single database snapshot for both benchmarks. A late backfill cannot enter an earlier trade. */
  public Tape benchmark(UUID bondId, Timestamp decisionTime) {
    return jdbc.queryForObject("""
        WITH eligible AS NOT MATERIALIZED (
          SELECT id, bond_id, side, source, price, quantity, printed_at, created_at FROM market_prints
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
               coalesce(jsonb_agg(jsonb_build_object(
                 'id', id, 'bond_id', bond_id, 'source', source, 'side', side,
                 'quantity', quantity, 'price', price,
                 'printed_at', to_char(printed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                 'created_at', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
               ) ORDER BY printed_at DESC, id DESC), '[]'::jsonb)::text AS observations,
               CASE WHEN count(*) = 0 THEN 'NO_PRINTS'
                    WHEN EXISTS (SELECT 1 FROM recent) THEN 'LAST_30_MINUTES'
                    ELSE 'LAST_10_PRINTS' END AS window_name
        FROM sample
        """, (rs, row) -> {
          var quantity = rs.getBigDecimal("volume");
          var vwap = quantity.signum() == 0 ? null : Numbers.div(rs.getBigDecimal("notional"), quantity);
          return new Tape(rs.getBigDecimal("latest"), rs.getTimestamp("latest_at"), vwap,
              rs.getString("window_name"), rs.getLong("prints"), quantity, new RawValue(rs.getString("observations")));
        }, bondId, decisionTime, decisionTime, decisionTime);
  }
}
