package com.bondworks.dealers;

import com.bondworks.common.ApiException;
import com.bondworks.common.Numbers;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class DealerService {
  private final JdbcTemplate jdbc;

  public DealerService(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  public List<Map<String, Object>> list() {
    return jdbc.queryForList("""
        SELECT id, code, name, personality, avg_latency_ms, base_spread_bps,
               response_probability, aggressiveness, size_capacity
        FROM dealers
        ORDER BY code
        """);
  }

  public List<Map<String, Object>> recommendations(UUID bondId, String side, BigDecimal quantity) {
    var rows = jdbc.queryForList("""
        WITH history AS (
          SELECT dealer_id, AVG(historical_price_quality) AS price_quality, AVG(response_rate) AS response_rate,
                 AVG(latency_score) AS latency_score, AVG(sector_win_rate) AS win_rate, AVG(size_capacity) AS capacity
          FROM dealer_statistics_snapshot
          GROUP BY dealer_id
        ), candidates AS (
          SELECT d.id, d.code, d.name, d.personality, d.avg_latency_ms,
                 COALESCE(a.stance, 'NEUTRAL') AS stance,
                 b.code = ? AND d.code = ANY (?::text[]) AS scripted, d.size_capacity AS profile_capacity,
                 COALESCE(a.description, 'Neutral inventory') ||
                   CASE WHEN s.dealer_id IS NOT NULL THEN ''
                        WHEN h.dealer_id IS NOT NULL THEN ' · All-sector history'
                        ELSE ' · Dealer profile' END AS rationale,
                 COALESCE(s.historical_price_quality, h.price_quality, 0.5) AS historical_price_quality,
                 COALESCE(s.response_rate, h.response_rate, d.response_probability) AS response_rate,
                 COALESCE(s.latency_score, h.latency_score, 0.5) AS latency_score,
                 COALESCE(s.sector_win_rate, h.win_rate, 0.5) AS sector_win_rate,
                 COALESCE(s.size_capacity, h.capacity, d.size_capacity) AS size_capacity,
                 CASE WHEN ? AND a.source = 'SIMULATED_INVENTORY' THEN 1 - a.inventory_fit_score
                      ELSE COALESCE(a.inventory_fit_score, 0.55) END AS profile_fit
          FROM dealers d
          JOIN bonds b ON b.id = ?
          LEFT JOIN dealer_statistics_snapshot s ON s.dealer_id = d.id AND s.sector = b.sector
          LEFT JOIN history h ON h.dealer_id = d.id
          LEFT JOIN dealer_axes a ON a.dealer_id = d.id AND a.bond_id = b.id
        ), weighted AS (
          SELECT *, CASE WHEN scripted THEN 0.5 ELSE profile_fit END AS inventory_fit,
                 CASE WHEN scripted THEN 0 ELSE ?::numeric * 0.15 END AS size_weight_shift
          FROM candidates
        )
        SELECT *, ROUND(100 * (
            (0.30 - size_weight_shift) * historical_price_quality + 0.20 * response_rate + 0.15 * latency_score
          + 0.15 * sector_win_rate + (0.10 + size_weight_shift) * size_capacity + 0.10 * inventory_fit
        ), 0) AS score
        FROM weighted
        ORDER BY score DESC, code
        """, ScriptedTreasury.BOND, ScriptedTreasury.dealerCodes(),
        "SELL".equalsIgnoreCase(side), bondId, SizeImpact.pressure(quantity));
    if (rows.isEmpty() && !jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM bonds WHERE id = ?)", Boolean.class, bondId)) {
      throw new ApiException(HttpStatus.NOT_FOUND, "BOND_NOT_FOUND", "Bond not found");
    }
    for (var row : rows) {
      row.remove("profile_fit");
      if (Boolean.TRUE.equals(row.get("scripted"))) {
        var script = ScriptedTreasury.lookup(ScriptedTreasury.BOND, row.get("code"));
        row.put("script", script);
        row.put("rationale", "Scripted demo · " + script.description(side));
      }
      var capacity = Numbers.bd(row.remove("profile_capacity"));
      row.put("size_premium_bps", Boolean.TRUE.equals(row.get("scripted"))
          ? BigDecimal.ZERO : SizeImpact.premiumBps(quantity, capacity));
      row.put("capacity_weight", new BigDecimal("0.10").add(Numbers.bd(row.remove("size_weight_shift"))));
    }
    return rows;
  }

  public List<Map<String, Object>> performance() {
    return jdbc.queryForList("""
        WITH invitations AS (
          -- The historical demo quotes predate the invitation records.
          SELECT dealer_id, rfq_id FROM rfq_dealers
          UNION
          SELECT dealer_id, rfq_id FROM quotes
        ), stats AS (
          SELECT d.id, d.code,
                 COUNT(DISTINCT rd.rfq_id) AS rfqs,
                 COUNT(q.id) AS quotes,
                 COUNT(t.id) AS wins,
                 COALESCE(AVG(q.spread_bps), d.base_spread_bps) AS avg_spread,
                 COALESCE(AVG(q.latency_ms), d.avg_latency_ms) AS avg_latency
          FROM dealers d
          LEFT JOIN invitations rd ON rd.dealer_id = d.id
          LEFT JOIN quotes q ON q.dealer_id = d.id AND q.rfq_id = rd.rfq_id
          LEFT JOIN trades t ON t.quote_id = q.id
          GROUP BY d.id, d.code, d.base_spread_bps, d.avg_latency_ms
        )
        SELECT code AS dealer, rfqs, quotes, wins,
               CASE WHEN quotes = 0 THEN 0 ELSE ROUND((wins::numeric / quotes::numeric) * 100, 1) END AS win_rate,
               ROUND(avg_spread, 1) AS avg_spread_bps,
               ROUND(avg_latency, 0) AS avg_latency_ms
        FROM stats
        ORDER BY win_rate DESC, avg_spread_bps ASC, dealer
        """);
  }

  public Map<String, Object> performanceSummary(List<Map<String, Object>> rows) {
    BigDecimal totalRfqs = BigDecimal.ZERO;
    BigDecimal totalWins = BigDecimal.ZERO;
    BigDecimal totalQuotes = BigDecimal.ZERO;
    BigDecimal weightedLatency = BigDecimal.ZERO;
    String primary = rows.isEmpty() ? "N/A" : String.valueOf(rows.getFirst().get("dealer"));
    for (Map<String, Object> row : rows) {
      BigDecimal rfqs = Numbers.bd(row.get("rfqs"));
      BigDecimal quotes = Numbers.bd(row.get("quotes"));
      totalRfqs = totalRfqs.add(rfqs);
      totalQuotes = totalQuotes.add(quotes);
      totalWins = totalWins.add(Numbers.bd(row.get("wins")));
      weightedLatency = weightedLatency.add(Numbers.bd(row.get("avg_latency_ms")).multiply(quotes));
    }
    BigDecimal winRate = Numbers.div(totalWins.multiply(BigDecimal.valueOf(100)), totalQuotes);
    BigDecimal latency = Numbers.div(weightedLatency, totalQuotes);
    return Map.of(
        "total_rfqs_sent", totalRfqs,
        "aggregate_win_rate", Numbers.scale(winRate, 1),
        "avg_execution_latency_ms", Numbers.scale(latency, 0),
        "primary_counterparty", primary);
  }
}
