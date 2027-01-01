package com.bondworks;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.bondworks.cache.QuoteBoardCacheService;
import com.bondworks.events.OutboxService;
import com.bondworks.marketdata.MarketDataService;
import com.bondworks.quotes.DealerSimulator;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.support.SendResult;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest(properties = {
    "spring.datasource.url=${BONDWORKS_TEST_DATABASE_URL:jdbc:tc:postgresql:16-alpine:///bondworks_test}",
    "bondworks.demo-api-key=demo-bondworks-local-key",
    "bondworks.kafka-enabled=false"
})
@AutoConfigureMockMvc
class TradingWorkflowTest {
  private static final String KEY = "demo-bondworks-local-key";

  @DynamicPropertySource
  static void isolateDatabase(DynamicPropertyRegistry registry) {
    String schema = "test_" + UUID.randomUUID().toString().replace("-", "");
    registry.add("spring.flyway.default-schema", () -> schema);
    registry.add("spring.datasource.hikari.schema", () -> schema);
  }

  @Autowired MockMvc mvc;
  @Autowired DealerSimulator simulator;
  @Autowired MarketDataService marketData;
  @Autowired JdbcTemplate jdbc;
  @Autowired ObjectMapper json;
  @Autowired TransactionTemplate transactions;
  @MockitoBean QuoteBoardCacheService cache;

  @Test
  @Transactional
  void tapeUsesOnlyValidPrintsAvailableAtTheDecision() {
    UUID bond = jdbc.queryForObject("SELECT id FROM bonds WHERE code = 'UST-10Y-2036'", UUID.class);
    var time = Timestamp.from(Instant.parse("2020-01-01T12:00:00Z"));
    jdbc.update("DELETE FROM market_prints WHERE bond_id = ?", bond);
    jdbc.update("""
        INSERT INTO market_prints (bond_id, price, quantity, side, printed_at, created_at)
        SELECT ?::uuid, price, volume, 'BUY', ?::timestamptz + age * interval '1 second',
               ?::timestamptz + arrival * interval '1 second'
        FROM (VALUES (102, 300, 0, 0), (100, 100, -1800, -1800), (200, 100, -1801, -1801),
                     (500, 100, 1, 0), (600, 100, -1, 1), (0, 200, -1, -1), (300, -1, -2, -2))
                     AS data(price, volume, age, arrival)
        """, bond, time, time);
    var tape = marketData.benchmark(bond, time);
    assertThat(tape.window()).isEqualTo("LAST_30_MINUTES");
    assertThat(tape.printCount()).isEqualTo(2);
    assertThat(tape.quantity()).isEqualByComparingTo("400");
    assertThat(tape.vwap()).isEqualByComparingTo("101.5");
    assertThat(tape.recentPrice()).isEqualByComparingTo("102");
    assertThat(tape.latestAt()).isEqualTo(time);
  }

  @Test
  @Transactional
  void thinTapeUsesOnlyTheLastTenPrintsAndLeavesMissingPricesNull() {
    UUID bond = jdbc.queryForObject("SELECT id FROM bonds WHERE code = 'UST-10Y-2036'", UUID.class);
    var time = Timestamp.from(Instant.parse("2020-01-01T12:00:00Z"));
    jdbc.update("DELETE FROM market_prints WHERE bond_id = ?", bond);
    var empty = marketData.benchmark(bond, time);
    assertThat(empty.window()).isEqualTo("NO_PRINTS");
    assertThat(empty.vwap()).isNull();
    assertThat(empty.recentPrice()).isNull();
    assertThat(empty.printCount()).isZero();
    jdbc.update("""
        INSERT INTO market_prints (bond_id, price, quantity, side, printed_at, created_at)
        SELECT ?::uuid, 100 + i, 100, 'SELL', ?::timestamptz - (30 + i) * interval '1 minute', ?::timestamptz
        FROM generate_series(1, 11) AS i
        """, bond, time, time);
    var tape = marketData.benchmark(bond, time);
    assertThat(tape.window()).isEqualTo("LAST_10_PRINTS");
    assertThat(tape.printCount()).isEqualTo(10);
    assertThat(tape.vwap()).isEqualByComparingTo("105.5");
    assertThat(tape.recentPrice()).isEqualByComparingTo("101");
  }

  @Test
  void competingExecutionsCreateOneTradeAndOneReport() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("CITI", "JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 2);
    List<UUID> quotes = quotes(rfq);
    try (var workers = Executors.newFixedThreadPool(2)) {
      var attempts = transactions.execute(tx -> {
        // Keep both requests at the RFQ lock until PostgreSQL sees two competing sessions.
        jdbc.queryForObject("SELECT id FROM rfqs WHERE id = ? FOR UPDATE", UUID.class, rfq);
        var first = workers.submit(() -> execute(rfq, quotes.getFirst(), "first"));
        var second = workers.submit(() -> execute(rfq, quotes.getLast(), "second"));
        await().pollInSameThread().atMost(10, SECONDS).until(() -> jdbc.queryForObject("""
            SELECT COUNT(DISTINCT pid) FROM pg_locks
            WHERE relation = 'rfqs'::regclass AND mode = 'RowShareLock' AND pid <> pg_backend_pid()
            """, Integer.class) == 2);
        return List.of(first, second);
      });
      var a = attempts.getFirst().get(10, SECONDS);
      var b = attempts.getLast().get(10, SECONDS);
      assertThat(List.of(a.getStatus(), b.getStatus())).containsExactlyInAnyOrder(200, 409);
      var rejected = a.getStatus() == 409 ? a : b;
      assertThat(json.readTree(rejected.getContentAsString()).get("code").asText()).isEqualTo("RFQ_ALREADY_EXECUTED");
    }
    assertThat(jdbc.queryForObject("SELECT count(*) FROM trades WHERE rfq_id = ?", Integer.class, rfq)).isOne();
    assertThat(jdbc.queryForObject("""
        SELECT count(*) FROM execution_analytics a JOIN trades t ON t.id = a.trade_id WHERE t.rfq_id = ?
        """, Integer.class, rfq)).isOne();
    assertThat(jdbc.queryForList("SELECT status FROM quotes WHERE rfq_id = ?", String.class, rfq))
        .containsExactlyInAnyOrder("EXECUTED", "INACTIVE");
  }

  @Test
  void sameKeyRetryReplaysTheOriginalTradeAndRejectsDifferentQuotes() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("CITI", "JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 2);
    List<UUID> quotes = quotes(rfq);
    var first = execute(rfq, quotes.getLast(), "retry");
    var retry = execute(rfq, quotes.getLast(), "retry");
    assertThat(first.getStatus()).isEqualTo(200);
    assertThat(retry.getStatus()).isEqualTo(200);
    JsonNode trade = json.readTree(first.getContentAsString());
    assertThat(json.readTree(retry.getContentAsString()).get("trade_id")).isEqualTo(trade.get("trade_id"));
    assertThat(trade.at("/analytics/selected_quote_rank").asInt()).isEqualTo(2);
    // Stored six-decimal quotes: (101.203878 - 101.182641) * 5,000,000 / 100.
    assertThat(trade.at("/analytics/missed_savings_usd").decimalValue()).isEqualByComparingTo("1061.85");
    var collision = execute(rfq, quotes.getFirst(), "retry");
    assertThat(collision.getStatus()).isEqualTo(409);
    assertThat(json.readTree(collision.getContentAsString()).path("code").asText())
        .isEqualTo("IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_REQUEST");
    assertThat(eventTypes(rfq)).containsExactly("RFQ_CREATED", "RFQ_SENT_TO_DEALERS",
        "QUOTE_RECEIVED", "QUOTE_RECEIVED", "BEST_EXECUTION_RATIONALE_SUBMITTED",
        "QUOTE_EXECUTED", "TRADE_CREATED", "ANALYTICS_GENERATED");
  }

  @Test
  void expiredQuoteCannotExecute() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 1);
    UUID quote = quotes(rfq).getFirst();
    jdbc.update("UPDATE quotes SET expires_at = now() - interval '1 second' WHERE id = ?", quote);
    var rejected = execute(rfq, quote, "expired");
    assertThat(rejected.getStatus()).isEqualTo(409);
    // The scheduled expiry job may already have marked the quote inactive.
    assertThat(json.readTree(rejected.getContentAsString()).path("code").asText())
        .isIn("QUOTE_EXPIRED", "QUOTE_INACTIVE");
    assertThat(jdbc.queryForObject("SELECT count(*) FROM trades WHERE rfq_id = ?", Integer.class, rfq)).isZero();
  }

  @Test
  void replayPreservesHistoricalTiesAndNewInsertionOrder() throws Exception {
    UUID seeded = UUID.fromString("cccccccc-0000-0000-0000-000000000001");
    assertThat(eventTypes(seeded)).containsExactly("RFQ_CREATED", "RFQ_SENT_TO_DEALERS",
        "QUOTE_RECEIVED", "QUOTE_EXECUTED", "TRADE_CREATED", "ANALYTICS_GENERATED");

    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("DB"));
    // Deliberately make the UUID order disagree with insertion order.
    jdbc.update("""
        INSERT INTO audit_events (id, event_type, entity_type, entity_id, created_at)
        VALUES ('ffffffff-ffff-ffff-ffff-ffffffffffff', 'FIRST', 'RFQ', ?, now()),
               ('00000000-0000-0000-0000-000000000000', 'SECOND', 'RFQ', ?, now())
        """, rfq, rfq);
    assertThat(eventTypes(rfq)).containsExactly("RFQ_CREATED", "RFQ_SENT_TO_DEALERS", "FIRST", "SECOND");
  }

  @Test
  void everySeededBondHasAllDealersAndUsableScores() throws Exception {
    var bonds = read("/api/bonds");
    assertThat(bonds.size()).isEqualTo(25);
    for (var bond : bonds) {
      var rows = read("/api/rfqs/recommendations?bond_id=" + bond.get("id").asText() + "&side=BUY&quantity=5000000");
      assertThat(rows.findValuesAsText("code")).as(bond.get("code").asText())
          .containsExactlyInAnyOrder("CITI", "JPM", "GS", "MS", "BOFA", "BARC", "DB");
      for (var dealer : rows) {
        assertThat(dealer.path("score").asInt(-1)).isBetween(0, 100);
        if (bond.get("sector").asText().equals("Municipal")) {
          assertThat(dealer.path("rationale").asText()).contains("All-sector history");
        }
      }
    }
  }

  @Test
  void nonDemoPricesReflectBondAndSideWhileDemoRemainsScripted() throws Exception {
    var pair = List.of("CITI", "GS");
    UUID buy = openRfq("TX-2033", "BUY", pair);
    UUID sell = openRfq("TX-2033", "SELL", pair);
    UUID other = openRfq("AAPL-2032", "BUY", pair);
    UUID demo = openRfq("UST-10Y-2036", "BUY", pair);
    for (UUID rfq : List.of(buy, sell, other, demo)) {
      await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 2);
    }
    assertThat(bestDealer(buy)).isEqualTo("GS");
    assertThat(bestDealer(sell)).isEqualTo("CITI");
    assertThat(bestDealer(other)).isEqualTo("CITI");
    assertThat(bestDealer(demo)).isEqualTo("CITI");
    assertThat(jdbc.queryForObject("SELECT spread_bps FROM quotes WHERE id = ?", BigDecimal.class,
        quotes(demo).getFirst())).isEqualByComparingTo("5.7");
  }

  @Test
  void largeOrdersUseDealerCapacityForBothGuidanceAndActualPrices() throws Exception {
    UUID bond = jdbc.queryForObject("SELECT id FROM bonds WHERE code = 'TX-2033'", UUID.class);
    String url = "/api/rfqs/recommendations?bond_id=" + bond + "&side=BUY&quantity=";
    var standard = read(url + "5000000");
    var large = read(url + "25000000");
    var capped = read(url + "50000000");
    assertThat(large).isEqualTo(capped);
    assertThat(standard.get(0).get("capacity_weight").decimalValue()).isEqualByComparingTo("0.10");
    assertThat(large.get(0).get("capacity_weight").decimalValue()).isEqualByComparingTo("0.25");
    int index = large.findValuesAsText("code").indexOf("CITI");
    assertThat(large.get(index).get("size_premium_bps").decimalValue()).isEqualByComparingTo("0.56");
    var normal = openRfq("TX-2033", "BUY", List.of("CITI"));
    var block = openRfq("TX-2033", "BUY", List.of("CITI"), 25_000_000);
    await().atMost(10, SECONDS).until(() -> quotes(normal).size() == 1 && quotes(block).size() == 1);
    var base = read("/api/rfqs/" + normal + "/quotes").get(0);
    var priced = read("/api/rfqs/" + block + "/quotes").get(0);
    assertThat(priced.get("spread_bps").decimalValue().subtract(base.get("spread_bps").decimalValue()))
        .isEqualByComparingTo("0.56");
    assertThat(priced.get("quote_reason").asText()).contains("size premium of 0.56");
  }

  @Test
  void demoGuidanceSeparatesScriptedPricingFromInventoryAndUnknownBonds() throws Exception {
    UUID bond = jdbc.queryForObject("SELECT id FROM bonds WHERE code = 'UST-10Y-2036'", UUID.class);
    for (var dealer : read("/api/rfqs/recommendations?bond_id=" + bond + "&side=SELL&quantity=50000000")) {
      assertThat(dealer.get("rationale").asText()).startsWith("Scripted demo").doesNotContain("BUY");
      assertThat(dealer.get("size_premium_bps").decimalValue()).isZero();
    }
    mvc.perform(get("/api/rfqs/recommendations?bond_id=" + UUID.randomUUID() + "&side=BUY&quantity=1")
        .header("X-API-Key", KEY)).andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("BOND_NOT_FOUND"));
  }

  @Test
  void dealerStatisticsCountActualQuotesAndExecutedQuotesOnce() throws Exception {
    // Add a second Citi win and an unanswered invitation to the seed history.
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("CITI", "JPM", "DB"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 2);
    assertThat(execute(rfq, quotes(rfq).getFirst(), "performance").getStatus()).isEqualTo(200);
    var rows = read("/api/dealers/performance");
    var quality = read("/api/execution-quality").get("dealer_win_rate");
    int totalWins = 0;
    int totalQuotes = 0;
    for (var row : rows.path("dealers")) {
      String code = row.get("dealer").asText();
      int wins = jdbc.queryForObject("SELECT count(*) FROM trades t JOIN dealers d ON t.dealer_id=d.id WHERE d.code=?",
          Integer.class, code);
      int count = jdbc.queryForObject("SELECT count(*) FROM quotes q JOIN dealers d ON q.dealer_id=d.id WHERE d.code=?",
          Integer.class, code);
      assertThat(row.path("quotes").asInt()).isEqualTo(count);
      assertThat(row.path("wins").asInt()).isEqualTo(wins);
      assertThat(row.path("win_rate").decimalValue()).isEqualByComparingTo(rate(wins, count));
      assertThat(quality).anySatisfy(dealer -> {
        assertThat(dealer.path("dealer").asText()).isEqualTo(code);
        assertThat(dealer.path("win_rate").decimalValue()).isEqualByComparingTo(rate(wins, count));
      });
      if (code.equals("DB")) {
        assertThat(row.path("rfqs").asInt()).isPositive();
        assertThat(count).isZero();
      }
      totalWins += wins;
      totalQuotes += count;
    }
    assertThat(rows.at("/summary/aggregate_win_rate").decimalValue())
        .isEqualByComparingTo(rate(totalWins, totalQuotes));
  }

  @Test
  void cancellationIsIdempotentAndCannotReplaceAFillOrExpiry() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("JPM", "JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 1);
    for (int i = 0; i < 2; i++) {
      mvc.perform(post("/api/rfqs/{id}/cancel", rfq).header("X-API-Key", KEY))
          .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("CANCELLED"));
    }
    assertThat(eventTypes(rfq)).containsOnlyOnce("RFQ_CANCELLED");
    assertThat(jdbc.queryForList("SELECT topic FROM outbox_events WHERE event_key = ?", String.class, rfq.toString()))
        .containsOnlyOnce("rfq.cancelled").doesNotContain("rfq.expired");
    assertThat(execute(rfq, quotes(rfq).getFirst(), "cancelled").getStatus()).isEqualTo(409);
    assertThat(read("/api/rfqs/" + rfq + "/quotes").at("/0/status").asText()).isEqualTo("INACTIVE");

    UUID expired = openRfq("UST-10Y-2036", "BUY", List.of("DB"));
    jdbc.update("UPDATE rfqs SET expires_at = now() WHERE id = ?", expired);
    mvc.perform(post("/api/rfqs/{id}/cancel", expired).header("X-API-Key", KEY))
        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("RFQ_EXPIRED"));
    mvc.perform(post("/api/rfqs/cccccccc-0000-0000-0000-000000000001/cancel").header("X-API-Key", KEY))
        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("RFQ_ALREADY_EXECUTED"));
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

  @Test
  void aShortenedDeadlineClosesTheBoardBeforeTheExpiryJobRuns() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 1);
    transactions.executeWithoutResult(tx -> {
      jdbc.update("UPDATE rfqs SET expires_at = clock_timestamp() WHERE id = ?", rfq);
      try {
        assertThat(read("/api/rfqs/" + rfq).get("status").asText()).isEqualTo("EXPIRED");
        assertThat(read("/api/rfqs/" + rfq + "/quotes").at("/0/status").asText()).isEqualTo("EXPIRED");
        var replay = read("/api/event-replay/rfqs/" + rfq);
        assertThat(replay.at("/rfq/status").asText()).isEqualTo("EXPIRED");
        assertThat(replay.at("/rfq/expiry_pending").asBoolean()).isTrue();
        JsonNode row = read("/api/rfqs").get(0);
        assertThat(row.get("id").asText()).isEqualTo(rfq.toString());
        assertThat(row.get("best_price").isNull()).isTrue();
      } catch (Exception e) {
        throw new AssertionError(e);
      }
    });
    await().atMost(10, SECONDS).untilAsserted(() ->
        assertThat(eventTypes(rfq)).endsWith("QUOTE_EXPIRED", "RFQ_EXPIRED"));
    assertThat(jdbc.queryForObject("SELECT status FROM quotes WHERE rfq_id = ?", String.class, rfq))
        .isEqualTo("EXPIRED");
  }

  @Test
  void demoSessionAndApiKeyIdentifyTheSameTrader() throws Exception {
    var login = mvc.perform(post("/api/auth/demo-login")).andExpect(status().isOk()).andReturn();
    var body = json.readTree(login.getResponse().getContentAsString());
    assertThat(read("/api/auth/me")).isEqualTo(body.get("user"));
    mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + body.get("token").asText()))
        .andExpect(status().isOk()).andExpect(jsonPath("$.email").value("trader@demo.com"));
  }

  @Test
  void sellTiesFavorTheEarlierQuoteAndNonBestRequiresRationale() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "SELL", List.of("CITI", "JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 2);
    var ids = jdbc.queryForList("SELECT id FROM quotes WHERE rfq_id = ? ORDER BY received_at, id", UUID.class, rfq);
    jdbc.update("UPDATE quotes SET price = 101, received_at = now() WHERE rfq_id = ?", rfq);
    jdbc.update("UPDATE quotes SET received_at = received_at - interval '1 second' WHERE id = ?", ids.getFirst());
    mvc.perform(post("/api/rfqs/{id}/execute", rfq).header("X-API-Key", KEY)
        .header("Idempotency-Key", "tie").contentType(MediaType.APPLICATION_JSON)
        .content(json.writeValueAsBytes(Map.of("quote_id", ids.getLast()))))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.code").value("BEST_EXECUTION_RATIONALE_REQUIRED"));
    var result = execute(rfq, ids.getFirst(), "tie");
    assertThat(result.getStatus()).isEqualTo(200);
    assertThat(json.readTree(result.getContentAsString()).path("selected_quote_rank").asInt()).isOne();
  }

  @Test
  void nonBestFillRequiresAnAuditableReasonAndAllowsCorrection() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("CITI", "JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 2);
    var quote = quotes(rfq).getLast();
    for (var invalid : List.of(
        Map.entry(Map.of("reason_code", List.of("OTHER")), "INVALID_REASON_CODE"),
        Map.entry(Map.of("reason_code", "INVALID"), "INVALID_REASON_CODE"),
        Map.entry(Map.of("reason_code", "OTHER", "reason_text", "  "), "REASON_TEXT_REQUIRED"),
        Map.entry(Map.of("reason_code", "OTHER", "reason_text", 42), "INVALID_REASON_TEXT"),
        Map.entry(Map.of("reason_code", "OTHER", "reason_text", "x".repeat(1001)), "INVALID_REASON_TEXT"))) {
      var body = new java.util.HashMap<String, Object>(invalid.getKey());
      body.put("quote_id", quote);
      mvc.perform(post("/api/rfqs/{id}/execute", rfq).header("X-API-Key", KEY)
          .header("Idempotency-Key", "correct").contentType(MediaType.APPLICATION_JSON)
          .content(json.writeValueAsBytes(body))).andExpect(status().isUnprocessableEntity())
          .andExpect(jsonPath("$.code").value(invalid.getValue()));
    }
    assertThat(eventTypes(rfq)).doesNotContain("TRADE_CREATED", "BEST_EXECUTION_RATIONALE_SUBMITTED");
    var response = mvc.perform(post("/api/rfqs/{id}/execute", rfq).header("X-API-Key", KEY)
        .header("Idempotency-Key", "correct").contentType(MediaType.APPLICATION_JSON)
        .content(json.writeValueAsBytes(Map.of("quote_id", quote, "reason_code", "OTHER",
            "reason_text", "  Counterparty allocation limit  "))))
        .andExpect(status().isOk()).andReturn().getResponse();
    String trade = json.readTree(response.getContentAsString()).get("trade_id").asText();
    var evidence = read("/api/trades/" + trade + "/evidence");
    assertThat(evidence.get("reason_code").asText()).isEqualTo("OTHER");
    assertThat(evidence.get("reason_text").asText()).isEqualTo("Counterparty allocation limit");
  }

  @Test
  void invalidInstructionsReturnFieldSpecificErrors() throws Exception {
    mvc.perform(post("/api/rfqs").header("X-API-Key", KEY).contentType(MediaType.APPLICATION_JSON).content("{"))
        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
    mvc.perform(get("/api/rfqs/invalid-id").header("X-API-Key", KEY))
        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
    var base = Map.<String, Object>of("bond_code", "AAPL-2032", "dealer_codes", List.of("JPM"), "quantity", 1000);
    for (var invalid : List.of(
        Map.entry(Map.of("time_in_force_seconds", "fast"), "INVALID_TIF"),
        Map.entry(Map.of("quantity", "0.001"), "INVALID_QUANTITY"),
        Map.entry(Map.of("quantity", "1000000000000000000"), "INVALID_QUANTITY"),
        Map.entry(Map.of("settlement_date", "2027-02-30"), "INVALID_SETTLEMENT_DATE"),
        Map.entry(Map.of("bond_id", UUID.randomUUID()), "BOND_NOT_FOUND"),
        Map.entry(Map.of("dealer_codes", List.of("JPM", "UNKNOWN")), "UNKNOWN_DEALER"),
        Map.entry(Map.of("dealer_ids", "CITI"), "INVALID_DEALERS"))) {
      var body = new java.util.HashMap<>(base);
      body.putAll(invalid.getKey());
      mvc.perform(post("/api/rfqs").header("X-API-Key", KEY).contentType(MediaType.APPLICATION_JSON)
          .content(json.writeValueAsBytes(body))).andExpect(status().is4xxClientError())
          .andExpect(jsonPath("$.code").value(invalid.getValue()));
    }
  }

  @Test
  void seededBlotterAndSearchExposeTheWholeLifecycle() throws Exception {
    String id = "cccccccc-0000-0000-0000-000000000001";
    assertThat(read("/api/rfqs/" + id).get("dealers").size()).isEqualTo(4);
    JsonNode audit = read("/api/audit-events?search=" + id);
    assertThat(audit.size()).isEqualTo(6);
    assertThat(audit.at("/0/payload/selected_quote_rank").asInt()).isOne();
    assertThat(read("/api/event-replay/rfqs/" + id).at("/events/0/payload/side").asText()).isEqualTo("BUY");
    assertThat(read("/api/audit-events?search=trader").get(0).get("actor").asText()).isEqualTo("Demo Trader");
  }

  @Test
  @Transactional
  @SuppressWarnings("unchecked")
  void outboxWaitsForAcknowledgementAndRetriesFailedSends() {
    KafkaTemplate<String, String> kafka = mock(KafkaTemplate.class);
    var outbox = new OutboxService(jdbc, json, kafka, true);
    // Isolate this batch inside a rolled-back test transaction.
    jdbc.update("UPDATE outbox_events SET next_attempt_at = now() + interval '1 day'");
    var failed = new CompletableFuture<SendResult<String, String>>();
    var success = new CompletableFuture<SendResult<String, String>>();
    when(kafka.send(anyString(), anyString(), anyString())).thenReturn(failed).thenReturn(success);
    UUID key = UUID.randomUUID();
    outbox.enqueue("rfq.created", key, Map.of("rfq_id", key));
    String state = "SELECT status FROM outbox_events WHERE event_key = ?";
    outbox.publish();
    outbox.publish();
    verify(kafka, times(1)).send(anyString(), anyString(), anyString());
    assertThat(jdbc.queryForObject(state, String.class, key.toString())).isEqualTo("NEW");
    failed.completeExceptionally(new IllegalStateException("broker unavailable"));
    assertThat(jdbc.queryForObject(state, String.class, key.toString())).isEqualTo("NEW");
    jdbc.update("UPDATE outbox_events SET next_attempt_at = now() WHERE event_key = ?", key.toString());
    outbox.publish();
    success.complete(mock(SendResult.class));
    assertThat(jdbc.queryForObject(state, String.class, key.toString())).isEqualTo("PUBLISHED");
    assertThat(jdbc.queryForObject("SELECT attempts FROM outbox_events WHERE event_key = ?", Integer.class, key.toString())).isEqualTo(2);
  }

  @org.junit.jupiter.params.ParameterizedTest
  @org.junit.jupiter.params.provider.ValueSource(booleans = {true, false})
  void closingBetweenExpiryTicksPreservesExpiredQuotesAndTheirEvents(boolean fill) throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("CITI", "JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 2);
    var ids = quotes(rfq);
    transactions.executeWithoutResult(tx -> {
      // Hold the RFQ lock across the simulated deadline so the scheduled worker cannot take credit.
      jdbc.queryForObject("SELECT id FROM rfqs WHERE id = ? FOR UPDATE", UUID.class, rfq);
      jdbc.update("UPDATE quotes SET expires_at = clock_timestamp() WHERE id = ?", ids.getLast());
      try {
        if (fill) {
          assertThat(execute(rfq, ids.getFirst(), "close").getStatus()).isEqualTo(200);
        } else {
          mvc.perform(post("/api/rfqs/{id}/cancel", rfq).header("X-API-Key", KEY)).andExpect(status().isOk());
        }
      } catch (Exception ex) {
        throw new AssertionError(ex);
      }
    });
    assertThat(jdbc.queryForList("SELECT status FROM quotes WHERE rfq_id = ? ORDER BY price", String.class, rfq))
        .containsExactly(fill ? "EXECUTED" : "INACTIVE", "EXPIRED");
    assertThat(eventTypes(rfq)).containsOnlyOnce("QUOTE_EXPIRED")
        .containsSubsequence("QUOTE_EXPIRED", fill ? "QUOTE_EXECUTED" : "RFQ_CANCELLED");
    assertThat(jdbc.queryForObject("SELECT count(*) FROM outbox_events WHERE event_key = ? AND topic = 'quote.expired'",
        Integer.class, ids.getLast().toString())).isOne();
  }

  @Test
  void quoteSnapshotExcludesExpiredQuotesAndPreservesTheActualCostAndRationale() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("CITI", "JPM", "GS"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 3);
    var ids = quotes(rfq);
    jdbc.update("UPDATE quotes SET expires_at = clock_timestamp() WHERE id = ?", ids.get(1));
    var result = execute(rfq, ids.getLast(), "snapshot");
    assertThat(result.getStatus()).isEqualTo(200);
    var tradeId = json.readTree(result.getContentAsString()).path("trade_id").asText();
    var trade = read("/api/trades/" + tradeId);
    var evidence = read("/api/trades/" + tradeId + "/evidence");
    assertThat(evidence).isEqualTo(trade.path("evidence"));
    assertThat(evidence.get("quotes").size()).isEqualTo(2);
    assertThat(evidence.at("/quotes/0/quote_id").asText()).isEqualTo(ids.getFirst().toString());
    assertThat(evidence.at("/quotes/1/cost_vs_best_usd").decimalValue()).isEqualByComparingTo("1061.85");
    assertThat(evidence.at("/analytics/selected_quote_rank").asInt()).isEqualTo(2);
    assertThat(evidence.get("reason_code").asText()).isEqualTo("SETTLEMENT_RELIABILITY");
    assertThat(evidence.get("invited").asInt()).isEqualTo(3);
    assertThat(evidence.get("simulated").asBoolean()).isTrue();
    jdbc.update("UPDATE quotes SET expires_at = now() WHERE rfq_id = ?", rfq);
    assertThat(read("/api/trades/" + tradeId + "/evidence")).isEqualTo(evidence);
  }

  @Test
  void stalePriceConfirmationIsRejectedWithoutConsumingTheKey() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("CITI", "JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 2);
    var ids = quotes(rfq);
    mvc.perform(post("/api/rfqs/{id}/execute", rfq).header("X-API-Key", KEY)
        .header("Idempotency-Key", "changed").contentType(MediaType.APPLICATION_JSON)
        .content(json.writeValueAsBytes(Map.of("quote_id", ids.getLast(), "expected_best_quote_id", ids.getLast(),
            "reason_code", "FASTER_RESPONSE"))))
        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("BEST_QUOTE_CHANGED"));
    assertThat(eventTypes(rfq)).doesNotContain("TRADE_CREATED");
    assertThat(execute(rfq, ids.getFirst(), "changed").getStatus()).isEqualTo(200);
  }

  @Test
  void historicalAndMissingTradesDoNotFabricateEvidence() throws Exception {
    var id = jdbc.queryForObject("SELECT id FROM trades WHERE rfq_id='cccccccc-0000-0000-0000-000000000001'", UUID.class);
    mvc.perform(get("/api/trades/{id}/evidence", id).header("X-API-Key", KEY))
        .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("SNAPSHOT_UNAVAILABLE"));
    mvc.perform(get("/api/trades/{id}/analytics", UUID.randomUUID()).header("X-API-Key", KEY))
        .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("ANALYTICS_NOT_FOUND"));
  }

  @Test
  void twoRecoveryWorkersAndATimerCannotDoubleQuote() throws Exception {
    UUID rfq = openRfq("UST-10Y-2036", "BUY", List.of("BARC", "DB"));
    assertThat(jdbc.update("""
        UPDATE rfq_dealers SET response_due_at = now() - interval '2 seconds'
        WHERE rfq_id = ? AND response_due_at IS NOT NULL
        """, rfq)).isOne();
    simulator.recoverOverdueResponses();
    simulator.recoverOverdueResponses();
    await().atMost(4, SECONDS).until(() -> quotes(rfq).size() == 1);
    assertThat(jdbc.queryForObject("SELECT count(response_due_at) FROM rfq_dealers WHERE rfq_id = ?",
        Integer.class, rfq)).isZero();
    assertThat(eventTypes(rfq)).containsOnlyOnce("QUOTE_RECEIVED");
    assertThat(execute(rfq, quotes(rfq).getFirst(), "recovered").getStatus()).isEqualTo(200);
  }

  private BigDecimal rate(int wins, int quotes) {
    return quotes == 0 ? BigDecimal.ZERO : BigDecimal.valueOf(100L * wins)
        .divide(BigDecimal.valueOf(quotes), 1, RoundingMode.HALF_UP);
  }

  private String bestDealer(UUID rfq) {
    return jdbc.queryForObject("""
        SELECT d.code FROM quotes q JOIN dealers d ON d.id = q.dealer_id
        WHERE q.rfq_id = ? ORDER BY CASE WHEN q.side = 'BID' THEN -price ELSE price END LIMIT 1
        """, String.class, rfq);
  }

  private List<String> eventTypes(UUID rfq) throws Exception {
    JsonNode events = read("/api/event-replay/rfqs/" + rfq).get("events");
    for (int i = 0; i < events.size(); i++) {
      assertThat(events.get(i).get("sequence").asInt()).isEqualTo(i + 1);
    }
    return events.findValuesAsText("event_type");
  }

  private JsonNode read(String path) throws Exception {
    var response = mvc.perform(get(path).header("X-API-Key", KEY))
        .andExpect(status().isOk()).andReturn().getResponse();
    return json.readTree(response.getContentAsString());
  }

  private UUID openRfq(String bond, String side, List<String> dealers) throws Exception {
    return openRfq(bond, side, dealers, 5_000_000);
  }

  private UUID openRfq(String bond, String side, List<String> dealers, long quantity) throws Exception {
    var response = mvc.perform(post("/api/rfqs").header("X-API-Key", KEY)
        .contentType(MediaType.APPLICATION_JSON)
        .content(json.writeValueAsBytes(Map.of(
            "bond_code", bond, "side", side, "quantity", quantity, "dealer_codes", dealers))))
        .andExpect(status().isOk()).andReturn().getResponse();
    return UUID.fromString(json.readTree(response.getContentAsString()).get("id").asText());
  }

  private List<UUID> quotes(UUID rfq) {
    return jdbc.queryForList("SELECT id FROM quotes WHERE rfq_id = ? ORDER BY price", UUID.class, rfq);
  }

  private MockHttpServletResponse execute(UUID rfq, UUID quote, String key) throws Exception {
    return mvc.perform(post("/api/rfqs/{id}/execute", rfq).header("X-API-Key", KEY)
        .header("Idempotency-Key", key).contentType(MediaType.APPLICATION_JSON)
        .content("""
            {"quote_id":"%s","reason_code":"SETTLEMENT_RELIABILITY"}
            """.formatted(quote))).andReturn().getResponse();
  }
}
