package com.bondworks;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class LiveBoardTest extends PostgresWorkflow {
  @Test
  void oneSnapshotTracksInvitationsPricesAndFill() throws Exception {
    var rfq = openRfq("UST-10Y-2036", "BUY", List.of("JPM", "CITI", "DB"));
    String path = "/api/rfqs/" + rfq + "/board";
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 2);
    var snapshot = read(path);
    var cutoff = Instant.parse(snapshot.get("as_of").asText());
    assertThat(snapshot.get("status").asText()).isEqualTo("QUOTING");
    assertThat(snapshot.get("dealers").size()).isEqualTo(3);
    assertThat(snapshot.get("quotes")).isEqualTo(read("/api/rfqs/" + rfq + "/quotes"));
    for (var quote : snapshot.get("quotes")) {
      assertThat(Instant.parse(quote.get("received_at").asText())).isBeforeOrEqualTo(cutoff);
      assertThat(Instant.parse(quote.get("expires_at").asText())).isAfter(cutoff);
    }
    var response = execute(rfq, quotes(rfq).getFirst(), "board");
    var closed = read(path);
    assertThat(closed.get("trade_id")).isEqualTo(json.readTree(response.getContentAsString()).get("trade_id"));
    assertThat(closed.get("status").asText()).isEqualTo("EXECUTED");
    assertThat(closed.get("quotes").findValuesAsText("status")).containsExactlyInAnyOrder("EXECUTED", "INACTIVE");
  }

  @Test
  void observedResponseIsMeasuredAtReceiptAndFrozenWithMicrosecondTimestamps() throws Exception {
    var rfq = openRfq("UST-10Y-2036", "BUY", List.of("JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 1);
    var quote = quotes(rfq).getFirst();
    // Simulate a delayed recovery with a half-millisecond rounding boundary.
    jdbc.update("""
        UPDATE rfqs r SET created_at = q.received_at - interval '2.3405 seconds'
        FROM quotes q WHERE q.id = ? AND r.id = q.rfq_id
        """, quote);
    var row = read("/api/rfqs/" + rfq + "/board").at("/quotes/0");
    assertThat(row.get("latency_ms").asInt()).isEqualTo(286);
    assertThat(row.get("observed_latency_ms").asInt()).isEqualTo(2341);
    var response = execute(rfq, quote, "time");
    var trade = json.readTree(response.getContentAsString()).get("trade_id").asText();
    var report = read("/api/trades/" + trade + "/evidence");
    assertThat(report.at("/quotes/0/observed_latency_ms").asInt()).isEqualTo(2341);
    Instant requested = Instant.parse(report.get("requested_at").asText());
    Instant received = Instant.parse(report.at("/quotes/0/received_at").asText());
    assertThat(java.time.Duration.between(requested, received).toNanos()).isEqualTo(2_340_500_000L);
  }

  @Test
  void deadlineClosesEveryQuoteEvenBeforeTheExpiryWorker() throws Exception {
    var rfq = openRfq("UST-10Y-2036", "SELL", List.of("JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 1);
    jdbc.update("UPDATE rfqs SET expires_at = statement_timestamp() WHERE id = ?", rfq);
    var board = read("/api/rfqs/" + rfq + "/board");
    assertThat(board.get("status").asText()).isEqualTo("EXPIRED");
    assertThat(board.at("/quotes/0/status").asText()).isEqualTo("EXPIRED");
    mvc.perform(get("/api/rfqs/{id}/board", UUID.randomUUID()).header("X-API-Key", KEY))
        .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("RFQ_NOT_FOUND"));
  }
}
