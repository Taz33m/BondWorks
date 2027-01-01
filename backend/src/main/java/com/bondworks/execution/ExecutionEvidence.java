package com.bondworks.execution;

import com.bondworks.analytics.AnalyticsService;
import com.bondworks.common.ApiException;
import com.bondworks.common.Numbers;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.util.RawValue;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class ExecutionEvidence {
  private final JdbcTemplate jdbc;
  private final ObjectMapper json;

  public ExecutionEvidence(JdbcTemplate jdbc, ObjectMapper json) {
    this.jdbc = jdbc;
    this.json = json;
  }

  /** The exact list used by the execution engine, frozen before releasing its RFQ lock. */
  public void capture(UUID tradeId, List<Map<String, Object>> ranked, AnalyticsService.Result result) {
    var document = jdbc.queryForMap("""
        SELECT 2 AS schema_version, true AS simulated, t.id AS trade_id, t.rfq_id, t.bond_id, t.side, t.quantity,
               t.quote_id AS selected_quote_id, t.execution_price, t.executed_at, t.settlement_date,
               r.created_at AS requested_at, r.expires_at, b.code AS bond_code, b.mid_price,
               b.mid_yield, d.code AS dealer, u.name AS trader, x.reason_code, x.reason_text,
               (SELECT count(*) FROM rfq_dealers rd WHERE rd.rfq_id = t.rfq_id) AS invited
        FROM trades t JOIN rfqs r ON r.id = t.rfq_id JOIN bonds b ON b.id = t.bond_id
        JOIN users u ON u.id = t.user_id JOIN dealers d ON d.id = t.dealer_id
        LEFT JOIN execution_rationales x ON x.trade_id = t.id
        WHERE t.id = ?
        """, tradeId);
    var quotes = new ArrayList<Map<String, Object>>();
    BigDecimal best = Numbers.bd(ranked.getFirst().get("price"));
    for (var q : ranked) {
      var cost = Numbers.bd(q.get("price")).subtract(best).abs()
          .multiply(Numbers.bd(document.get("quantity"))).movePointLeft(2);
      quotes.add(Map.of(
          "rank", quotes.size() + 1, "quote_id", q.get("id"), "dealer", q.get("dealer"),
          "price", q.get("price"), "spread_bps", q.get("spread_bps"), "latency_ms", q.get("latency_ms"),
          "observed_latency_ms", q.get("observed_latency_ms"),
          "received_at", ((Timestamp) q.get("received_at")).toInstant(),
          "expires_at", ((Timestamp) q.get("expires_at")).toInstant(),
          "cost_vs_best_usd", Numbers.scale(cost, 2)));
    }
    // Serialize the full PostgreSQL precision for offline verification of close races.
    for (String field : List.of("requested_at", "executed_at", "expires_at")) {
      document.put(field, ((Timestamp) document.get(field)).toInstant());
    }
    document.put("quotes", quotes);
    // These are the observations aggregated by the same SQL statement that priced the benchmark.
    document.put("tape_prints", result.tape().prints());
    var metrics = new java.util.LinkedHashMap<>(result.metrics());
    if (result.tape().latestAt() != null) {
      metrics.put("last_print_at", result.tape().latestAt().toInstant());
    }
    document.put("analytics", metrics);
    try {
      jdbc.update("INSERT INTO execution_evidence (trade_id, document) VALUES (?, ?::jsonb)",
          tradeId, json.writeValueAsString(document));
    } catch (JsonProcessingException ex) {
      throw new IllegalStateException("Could not record execution evidence", ex);
    }
  }

  public RawValue find(UUID tradeId) {
    var rows = jdbc.queryForList("SELECT document::text FROM execution_evidence WHERE trade_id = ?", String.class, tradeId);
    // PostgreSQL has already validated this JSONB. Preserve decimal scale and
    // sub-millisecond timestamps exactly as returned by the download endpoint.
    return rows.isEmpty() ? null : new RawValue(rows.getFirst());
  }

  public String download(UUID tradeId) {
    var rows = jdbc.queryForList("""
        SELECT jsonb_pretty(e.document) FROM trades t
        LEFT JOIN execution_evidence e ON e.trade_id = t.id WHERE t.id = ?
        """, String.class, tradeId);
    if (rows.isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "TRADE_NOT_FOUND", "Trade not found");
    if (rows.getFirst() == null) {
      throw new ApiException(HttpStatus.NOT_FOUND, "SNAPSHOT_UNAVAILABLE", "This trade predates quote snapshots");
    }
    return rows.getFirst();
  }
}
