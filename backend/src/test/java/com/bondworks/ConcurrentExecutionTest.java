package com.bondworks;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletResponse;

class ConcurrentExecutionTest extends PostgresWorkflow {
  @Test
  void competingExecutionsCreateOneTradeAndOneReport() throws Exception {
    UUID rfq = quotedRfq();
    var ids = quotes(rfq);
    var results = race(rfq, () -> execute(rfq, ids.getFirst(), "first"), () -> execute(rfq, ids.getLast(), "second"));
    assertConflict(results, "RFQ_ALREADY_EXECUTED");
    assertOneFill(rfq);
    assertThat(jdbc.queryForList("SELECT status FROM quotes WHERE rfq_id = ?", String.class, rfq))
        .containsExactlyInAnyOrder("EXECUTED", "INACTIVE");
  }

  @Test
  void simultaneousRetriesWaitForTheSameCommittedResponse() throws Exception {
    UUID rfq = quotedRfq();
    UUID quote = quotes(rfq).getLast();
    var results = race(rfq, () -> execute(rfq, quote, "retry"), () -> execute(rfq, quote, "retry"));
    assertThat(results).extracting(MockHttpServletResponse::getStatus).containsExactly(200, 200);
    assertThat(json.readTree(results.getFirst().getContentAsString()))
        .isEqualTo(json.readTree(results.getLast().getContentAsString()));
    assertOneFill(rfq);
    assertThat(eventTypes(rfq)).containsOnlyOnce("BEST_EXECUTION_RATIONALE_SUBMITTED");
  }

  @Test
  void conflictingConcurrentRetriesCannotReuseTheWinningResponse() throws Exception {
    UUID rfq = quotedRfq();
    var ids = quotes(rfq);
    var results = race(rfq, () -> execute(rfq, ids.getFirst(), "same"), () -> execute(rfq, ids.getLast(), "same"));
    assertConflict(results, "IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_REQUEST");
    assertOneFill(rfq);
  }

  @Test
  void executionAndCancellationShareExactlyOneTerminalOutcome() throws Exception {
    UUID rfq = quotedRfq();
    UUID quote = quotes(rfq).getFirst();
    var results = race(rfq, () -> execute(rfq, quote, "execute"),
        () -> mvc.perform(post("/api/rfqs/{id}/cancel", rfq).header("X-API-Key", KEY)).andReturn().getResponse());
    if (results.getFirst().getStatus() == 200) {
      assertConflict(results, "RFQ_ALREADY_EXECUTED");
      assertOneFill(rfq);
      assertThat(eventTypes(rfq)).doesNotContain("RFQ_CANCELLED");
    } else {
      assertConflict(results, "RFQ_CANCELLED");
      assertThat(eventTypes(rfq)).containsOnlyOnce("RFQ_CANCELLED").doesNotContain("TRADE_CREATED");
      assertThat(jdbc.queryForObject("SELECT count(*) FROM trades WHERE rfq_id = ?", Integer.class, rfq)).isZero();
      assertThat(jdbc.queryForObject("SELECT count(*) FROM idempotency_keys WHERE endpoint = ?",
          Integer.class, "POST /api/rfqs/" + rfq + "/execute")).isZero();
    }
  }

  @Test
  void timeSpentWaitingForTheRfqLockCountsTowardExpiry() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 1);
    UUID quote = quotes(rfq).getFirst();
    try (var workers = Executors.newSingleThreadExecutor()) {
      var attempt = transactions.execute(tx -> {
        jdbc.queryForObject("SELECT id FROM rfqs WHERE id = ? FOR UPDATE", UUID.class, rfq);
        var future = workers.submit(() -> execute(rfq, quote, "delayed"));
        await().pollInSameThread().atMost(10, SECONDS).until(() -> jdbc.queryForObject("""
            SELECT count(*) FROM pg_locks WHERE relation = 'rfqs'::regclass
            AND mode = 'RowShareLock' AND pid <> pg_backend_pid()
            """, Integer.class) == 1);
        jdbc.update("UPDATE rfqs SET expires_at = clock_timestamp() WHERE id = ?", rfq);
        return future;
      });
      var response = attempt.get(10, SECONDS);
      assertThat(response.getStatus()).isEqualTo(409);
      assertThat(json.readTree(response.getContentAsString()).get("code").asText()).isEqualTo("RFQ_EXPIRED");
      assertThat(jdbc.queryForObject("SELECT count(*) FROM trades WHERE rfq_id = ?", Integer.class, rfq)).isZero();
    }
  }

  private UUID quotedRfq() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("CITI", "JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 2);
    return rfq;
  }

  private List<MockHttpServletResponse> race(UUID rfq, Callable<MockHttpServletResponse> first,
                                            Callable<MockHttpServletResponse> second) throws Exception {
    try (var workers = Executors.newFixedThreadPool(2)) {
      var attempts = transactions.execute(tx -> {
        jdbc.queryForObject("SELECT id FROM rfqs WHERE id = ? FOR UPDATE", UUID.class, rfq);
        var a = workers.submit(first);
        var b = workers.submit(second);
        // A retry can wait on the original transaction's key instead of the RFQ.
        // Follow the actual blocking chain so unrelated scheduler sessions cannot satisfy the barrier.
        await().pollInSameThread().atMost(10, SECONDS).until(() -> jdbc.queryForObject("""
            WITH RECURSIVE blocked(pid) AS (
              SELECT pg_backend_pid()
              UNION
              SELECT a.pid FROM pg_stat_activity a JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
            )
            SELECT count(*) FROM blocked WHERE pid <> pg_backend_pid()
            """, Integer.class) >= 2);
        return List.of(a, b);
      });
      return List.of(attempts.getFirst().get(10, SECONDS), attempts.getLast().get(10, SECONDS));
    }
  }

  private void assertConflict(List<MockHttpServletResponse> results, String code) throws Exception {
    assertThat(results).extracting(MockHttpServletResponse::getStatus).containsExactlyInAnyOrder(200, 409);
    var rejected = results.stream().filter(response -> response.getStatus() == 409).findFirst().orElseThrow();
    assertThat(json.readTree(rejected.getContentAsString()).get("code").asText()).isEqualTo(code);
  }

  private void assertOneFill(UUID rfq) throws Exception {
    assertThat(jdbc.queryForObject("SELECT count(*) FROM trades WHERE rfq_id = ?", Integer.class, rfq)).isOne();
    assertThat(jdbc.queryForObject("""
        SELECT count(*) FROM trades t JOIN execution_analytics a ON a.trade_id = t.id
        JOIN execution_evidence e ON e.trade_id = t.id WHERE t.rfq_id = ?
        """, Integer.class, rfq)).isOne();
    assertThat(jdbc.queryForObject("""
        SELECT count(*) FROM outbox_events WHERE topic = 'trade.executed' AND payload->>'rfq_id' = ?
        """, Integer.class, rfq.toString())).isOne();
    assertThat(eventTypes(rfq)).containsOnlyOnce("TRADE_CREATED", "ANALYTICS_GENERATED", "QUOTE_EXECUTED");
  }
}
