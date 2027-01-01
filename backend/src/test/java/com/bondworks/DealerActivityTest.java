package com.bondworks;

import static org.assertj.core.api.Assertions.assertThat;

import com.bondworks.dealers.DealerService;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

class DealerActivityTest extends PostgresWorkflow {
  @Autowired DealerService dealers;

  @Test
  void summaryWeightsRawDelaysAndChoosesMostFillsIndependentlyOfWinRate() {
    var one = Map.<String, Object>of("dealer", "AAA", "wins", 1, "quotes", 1,
        "rfqs", 2, "responses", 1, "total_latency_ms", 100);
    var two = Map.<String, Object>of("dealer", "CCC", "wins", 2, "quotes", 3,
        "rfqs", 4, "responses", 3, "total_latency_ms", 302);
    var result = dealers.performanceSummary(List.of(one, two));
    assertThat(result).containsEntry("primary_counterparty", "CCC")
        .containsEntry("total_wins", 3L)
        .containsEntry("avg_execution_latency_ms", new BigDecimal("101"))
        .containsEntry("response_rate", new BigDecimal("66.7"))
        .containsEntry("aggregate_win_rate", new BigDecimal("75.0"));
    assertThat(dealers.performanceSummary(List.of())).containsEntry("primary_counterparty", null)
        .containsEntry("avg_execution_latency_ms", null).containsEntry("response_rate", null);
  }

  @Test
  void bothDealerReportsAgreeWithDatabaseClockObservationsAndPreserveSilence() throws Exception {
    openRfq("UST-10Y-2036", "BUY", List.of("DB"));
    var rows = read("/api/dealers/performance").get("dealers");
    var delays = read("/api/execution-quality").get("dealer_latency_distribution");
    for (var row : rows) {
      var dealer = row.get("dealer").asText();
      var observed = jdbc.queryForList("""
          SELECT round(extract(epoch FROM q.received_at - r.created_at) * 1000)::bigint
          FROM quotes q JOIN rfqs r ON r.id = q.rfq_id JOIN dealers d ON d.id = q.dealer_id
          WHERE d.code = ? ORDER BY 1
          """, Long.class, dealer);
      assertThat(row.get("quotes").asLong()).isEqualTo(observed.size());
      if (observed.isEmpty()) {
        assertThat(row.path("avg_spread_bps").isNull()).isTrue();
        assertThat(row.path("avg_latency_ms").isNull()).isTrue();
        assertThat(row.path("p95_observed_latency_ms").isNull()).isTrue();
      } else {
        assertThat(row.get("p95_observed_latency_ms").asLong())
            .isEqualTo(observed.get((int) Math.ceil(observed.size() * 0.95) - 1));
      }
      assertThat(delays).anySatisfy(entry -> {
        assertThat(entry.get("dealer").asText()).isEqualTo(dealer);
        assertThat(entry.get("avg_observed_latency_ms")).isEqualTo(row.get("avg_observed_latency_ms"));
        assertThat(entry.get("p95_observed_latency_ms")).isEqualTo(row.get("p95_observed_latency_ms"));
      });
    }
  }
}
