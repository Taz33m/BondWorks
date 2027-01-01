package com.bondworks.dealers;

import com.bondworks.common.ApiException;
import com.bondworks.common.Numbers;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.LinkedHashMap;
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
        SELECT * FROM dealer_activity
        ORDER BY win_rate DESC, wins DESC, avg_spread_bps ASC NULLS LAST, dealer
        """);
  }

  public Map<String, Object> performanceSummary(List<Map<String, Object>> rows) {
    long invitations = 0, responses = 0, wins = 0, quotes = 0, latency = 0, mostFills = 0;
    String primary = null;
    for (var row : rows) {
      invitations += ((Number) row.get("rfqs")).longValue();
      responses += ((Number) row.get("responses")).longValue();
      long fills = ((Number) row.get("wins")).longValue();
      wins += fills;
      quotes += ((Number) row.get("quotes")).longValue();
      if (row.get("total_latency_ms") instanceof Number delay) latency += delay.longValue();
      String code = row.get("dealer").toString();
      if (fills > mostFills || (fills == mostFills && fills > 0 && code.compareTo(primary) < 0)) {
        primary = code;
        mostFills = fills;
      }
    }
    var summary = new LinkedHashMap<String, Object>();
    summary.put("total_rfqs_sent", invitations);
    summary.put("total_responses", responses);
    summary.put("total_quotes", quotes);
    summary.put("total_wins", wins);
    summary.put("aggregate_win_rate", ratio(wins, quotes));
    summary.put("response_rate", ratio(responses, invitations));
    summary.put("avg_execution_latency_ms", quotes == 0 ? null
        : BigDecimal.valueOf(latency).divide(BigDecimal.valueOf(quotes), 0, RoundingMode.HALF_UP));
    summary.put("primary_counterparty", primary);
    return summary;
  }

  private BigDecimal ratio(long numerator, long denominator) {
    return denominator == 0 ? null : BigDecimal.valueOf(numerator).movePointRight(2)
        .divide(BigDecimal.valueOf(denominator), 1, RoundingMode.HALF_UP);
  }
}
