package com.bondworks;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.sql.Timestamp;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class MarketTapeTest extends PostgresWorkflow {
  @Test
  void everySeedBondHasAValidTapeAndTheOriginalPrintsRemainUntouched() throws Exception {
    var cutoff = jdbc.queryForObject("SELECT statement_timestamp()", Timestamp.class);
    int modeled = 0;
    for (var bond : read("/api/bonds")) {
      UUID id = UUID.fromString(bond.get("id").asText());
      var prints = read("/api/bonds/" + id + "/market-prints");
      var sample = marketData.benchmark(id, cutoff);
      assertThat(sample.vwap()).as(bond.get("code").asText()).isPositive();
      assertThat(sample.latestAt()).isBeforeOrEqualTo(cutoff);
      assertThat(sample.recentPrice()).isEqualByComparingTo(prints.get(0).get("price").decimalValue());
      if (prints.get(0).get("source").asText().equals("SIM_MODEL")) {
        modeled++;
        assertThat(prints.size()).isEqualTo(12);
        assertThat(prints.findValuesAsText("side")).contains("BUY", "SELL");
        assertThat(prints.findValuesAsText("source")).containsOnly("SIM_MODEL");
        for (var print : prints) {
          assertThat(print.get("quantity").decimalValue()).isPositive();
          int comparison = print.get("price").decimalValue().compareTo(bond.get("mid_price").decimalValue());
          assertThat(comparison).isEqualTo(print.get("side").asText().equals("BUY") ? 1 : -1);
        }
      } else {
        assertThat(prints.findValuesAsText("source")).containsOnly("SIM_TRACE");
        assertThat(bond.get("code").asText()).isIn("UST-10Y-2036", "AAPL-2032", "MSFT-2031");
        assertThat(prints.size()).isEqualTo(bond.get("code").asText().equals("UST-10Y-2036") ? 7 : 1);
      }
    }
    assertThat(modeled).isEqualTo(22);
  }

  @Test
  void reportFreezesTheExactTapeAndSurvivesLaterCorrections() throws Exception {
    var rfq = openRfq("TX-2033", "BUY", List.of("CITI"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 1);
    var response = execute(rfq, quotes(rfq).getFirst(), "tape");
    String trade = json.readTree(response.getContentAsString()).get("trade_id").asText();
    String path = "/api/trades/" + trade + "/evidence";
    var report = read(path);
    assertThat(report.get("schema_version").asInt()).isEqualTo(2);
    var prints = report.get("tape_prints");
    assertThat(prints.size()).isPositive().isEqualTo(report.at("/analytics/tape_print_count").asInt());
    assertThat(prints.at("/0/bond_id")).isEqualTo(report.get("bond_id"));
    assertThat(prints.at("/0/price")).isEqualTo(report.at("/analytics/recent_print_price"));
    assertThat(prints.at("/0/source").asText()).isEqualTo("SIM_MODEL");
    transactions.executeWithoutResult(tx -> {
      tx.setRollbackOnly();
      UUID id = UUID.fromString(prints.at("/0/id").asText());
      assertThat(jdbc.update("UPDATE market_prints SET price=1 WHERE id=?", id)).isOne();
      try {
        assertThat(read(path)).isEqualTo(report);
        assertThat(read("/api/trades/" + trade).path("evidence")).isEqualTo(report);
      } catch (Exception ex) {
        throw new AssertionError(ex);
      }
    });
  }
}
