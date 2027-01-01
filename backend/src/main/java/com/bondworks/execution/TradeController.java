package com.bondworks.execution;

import com.bondworks.analytics.AnalyticsService;
import com.bondworks.common.ApiException;
import com.bondworks.common.HistoryPage;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/trades")
public class TradeController {
  private final JdbcTemplate jdbc;
  private final AnalyticsService analyticsService;
  private final ExecutionEvidence evidence;

  public TradeController(JdbcTemplate jdbc, AnalyticsService analyticsService, ExecutionEvidence evidence) {
    this.jdbc = jdbc;
    this.analyticsService = analyticsService;
    this.evidence = evidence;
  }

  @GetMapping
  List<Map<String, Object>> list() {
    return page("", null, 50).items();
  }

  @GetMapping("/page")
  HistoryPage page(@RequestParam(defaultValue = "") String search,
                   @RequestParam(required = false) UUID before,
                   @RequestParam(defaultValue = "50") int limit) {
    var rows = jdbc.queryForList("""
        SELECT t.id, t.rfq_id, t.side, t.quantity, t.execution_price, t.execution_yield, t.executed_at,
               b.code AS bond_code, b.ticker, d.code AS dealer,
               a.slippage_bps, a.selected_quote_rank
        FROM trades t
        JOIN bonds b ON b.id = t.bond_id
        JOIN dealers d ON d.id = t.dealer_id
        LEFT JOIN execution_analytics a ON a.trade_id = t.id
        WHERE (?::uuid IS NULL OR (t.executed_at, t.id) < (SELECT executed_at, id FROM trades WHERE id = ?))
          AND (? = '' OR strpos(lower(concat_ws(' ', t.id, t.rfq_id, b.code, b.ticker, b.issuer, t.side,
              d.code, d.name)), lower(?)) > 0)
        ORDER BY t.executed_at DESC, t.id DESC
        LIMIT ?
        """, before, before, search.strip(), search.strip(), HistoryPage.fetchSize(limit));
    return HistoryPage.of(rows, limit);
  }

  @GetMapping("/{id}")
  Map<String, Object> get(@PathVariable UUID id) {
    List<Map<String, Object>> rows = jdbc.queryForList("""
        SELECT t.id, t.rfq_id, t.quote_id, t.side, t.quantity, t.execution_price, t.execution_yield,
               t.settlement_date, t.executed_at,
               b.code AS bond_code, b.ticker, b.issuer, b.mid_price, b.mid_yield,
               d.code AS dealer, d.name AS dealer_name
        FROM trades t
        JOIN bonds b ON b.id = t.bond_id
        JOIN dealers d ON d.id = t.dealer_id
        WHERE t.id = ?
        """, id);
    if (rows.isEmpty()) {
      throw new ApiException(HttpStatus.NOT_FOUND, "TRADE_NOT_FOUND", "Trade not found");
    }
    Map<String, Object> trade = rows.getFirst();
    trade.put("analytics", analyticsService.getForTrade(id));
    trade.put("evidence", evidence.find(id));
    return trade;
  }

  @GetMapping(value = "/{id}/evidence", produces = "application/json")
  ResponseEntity<String> evidence(@PathVariable UUID id) {
    return ResponseEntity.ok()
        .header("Content-Disposition", "attachment; filename=bondworks-" + id + ".json")
        .body(evidence.download(id));
  }

  @GetMapping("/{id}/analytics")
  Map<String, Object> analytics(@PathVariable UUID id) {
    return analyticsService.getForTrade(id);
  }
}
