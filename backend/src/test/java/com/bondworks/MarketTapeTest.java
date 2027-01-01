package com.bondworks;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Timestamp;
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
}
