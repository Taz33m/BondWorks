package com.bondworks;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.math.BigDecimal;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ScriptedTreasuryTest extends PostgresWorkflow {
  @Test
  void ticketScheduleMatchesPersistedBidsIncludingSilenceAndShortLifetimes() throws Exception {
    UUID bond = jdbc.queryForObject("SELECT id FROM bonds WHERE code = 'UST-10Y-2036'", UUID.class);
    var panel = read("/api/rfqs/recommendations?bond_id=" + bond + "&side=SELL&quantity=1000000");
    assertThat(panel.size()).isEqualTo(7);
    UUID rfq = openRfq("UST-10Y-2036", "SELL", panel.findValuesAsText("code"), 1_000_000);
    // Advance every scheduled invitation. Recovered responses must follow the same script.
    jdbc.update("""
        UPDATE rfq_dealers SET response_due_at = now() - interval '1 second'
        WHERE rfq_id = ? AND response_due_at IS NOT NULL
        """, rfq);
    simulator.recoverOverdueResponses();
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 6);
    for (var row : panel) {
      var plan = row.path("script");
      String code = row.get("code").asText();
      assertThat(row.path("scripted").asBoolean()).isTrue();
      var actual = jdbc.queryForList("""
          SELECT q.side, q.spread_bps, q.latency_ms, q.expires_at = r.expires_at AS until_close,
                 extract(epoch FROM q.expires_at - q.received_at)::int AS seconds
          FROM quotes q JOIN dealers d ON q.dealer_id = d.id JOIN rfqs r ON r.id = q.rfq_id
          WHERE q.rfq_id = ? AND d.code = ?
          """, rfq, code);
      if (code.equals("DB")) {
        assertThat(plan.get("responds").asBoolean()).isFalse();
        assertThat(actual).isEmpty();
        continue;
      }
      assertThat(plan.get("responds").asBoolean()).isTrue();
      assertThat(row.get("rationale").asText()).contains("bps bid");
      assertThat(actual).hasSize(1);
      var quote = actual.getFirst();
      assertThat(quote.get("side")).isEqualTo("BID");
      assertThat(quote.get("latency_ms")).isEqualTo(plan.get("delay_ms").asInt());
      assertThat((BigDecimal) quote.get("spread_bps")).isEqualByComparingTo(plan.get("spread_bps").decimalValue());
      if (code.equals("BARC")) {
        assertThat(plan.get("ttl_seconds").asInt()).isEqualTo(3);
        assertThat(quote.get("seconds")).isEqualTo(3);
      } else {
        assertThat(quote.get("until_close")).isEqualTo(true);
      }
    }
  }
}
