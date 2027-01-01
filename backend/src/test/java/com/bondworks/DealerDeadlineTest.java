package com.bondworks;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class DealerDeadlineTest extends PostgresWorkflow {
  @Test
  void deadlineWhileWaitingOnInvitationCannotProduceAPhantomResponse() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("BARC"));
    jdbc.update("UPDATE rfqs SET expires_at = now() + interval '2 seconds' WHERE id = ?", rfq);
    // Allow time to lock the invitation before it enters the recovery queue.
    jdbc.update("UPDATE rfq_dealers SET response_due_at = now() + interval '250 milliseconds' WHERE rfq_id = ?", rfq);
    transactions.executeWithoutResult(tx -> {
      jdbc.queryForObject("SELECT dealer_id FROM rfq_dealers WHERE rfq_id = ? FOR UPDATE", UUID.class, rfq);
      await().pollInSameThread().atMost(3, SECONDS).until(() -> jdbc.queryForObject(
          "SELECT response_due_at < clock_timestamp() - interval '250 milliseconds' FROM rfq_dealers WHERE rfq_id = ?",
          Boolean.class, rfq));
      simulator.recoverOverdueResponses();
      await().pollInSameThread().atMost(5, SECONDS).until(() -> jdbc.queryForObject("""
          SELECT EXISTS(SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid)))
          """, Boolean.class));
      await().pollInSameThread().atMost(5, SECONDS).until(() -> jdbc.queryForObject(
          "SELECT expires_at <= clock_timestamp() FROM rfqs WHERE id = ?", Boolean.class, rfq));
    });
    await().atMost(5, SECONDS).until(() -> "EXPIRED".equals(
        jdbc.queryForObject("SELECT status FROM rfqs WHERE id = ?", String.class, rfq)));
    assertThat(quotes(rfq)).isEmpty();
    assertThat(read("/api/rfqs/" + rfq + "/board").at("/dealers/0/status").asText()).isEqualTo("SENT");
    assertThat(eventTypes(rfq)).containsOnlyOnce("RFQ_EXPIRED").doesNotContain("QUOTE_RECEIVED");
  }

  @Test
  void onlyInvitationsWithPersistedQuotesBecomeQuoted() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("DB", "JPM"));
    await().atMost(5, SECONDS).until(() -> quotes(rfq).size() == 1);
    var board = read("/api/rfqs/" + rfq + "/board");
    assertThat(board.get("dealers").findValuesAsText("status")).containsExactly("SENT", "QUOTED");
    assertThat(board.at("/quotes/0/dealer").asText()).isEqualTo("JPM");
  }
}
