package com.bondworks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.annotation.Transactional;

@Transactional
class HistoryPageTest extends PostgresWorkflow {
  @Test
  void tiedRequestsRemainReachableOnceAcrossPagesDuringNewActivity() throws Exception {
    for (int i = 0; i < 23; i++) openRfq("TX-2033", "BUY", List.of("JPM"));
    String url = "/api/rfqs/page?search=tx-2033&limit=5";
    var expected = jdbc.queryForList("""
        SELECT r.id::text FROM rfqs r JOIN bonds b ON b.id = r.bond_id
        WHERE b.code = 'TX-2033' ORDER BY r.created_at DESC, r.id DESC
        """, String.class);
    assertThat(read("/api/rfqs").size()).isEqualTo(20);
    var first = read(url);
    var found = new ArrayList<>(first.get("items").findValuesAsText("id"));
    assertThat(found).hasSize(5);
    var newer = openRfq("TX-2033", "BUY", List.of("GS"));
    jdbc.update("UPDATE rfqs SET created_at = now() + interval '1 second' WHERE id = ?", newer);
    var page = first;
    while (!page.get("next_before").isNull()) {
      page = read(url + "&before=" + page.get("next_before").asText());
      found.addAll(page.get("items").findValuesAsText("id"));
      assertThat(found).doesNotHaveDuplicates();
    }
    assertThat(found).containsExactlyElementsOf(expected);
    assertThat(read(url).at("/items/0/id").asText()).isEqualTo(newer.toString());
  }

  @Test
  void tradeTiesUseIdAndSearchIncludesRelatedRfqAndDealer() throws Exception {
    jdbc.update("UPDATE trades SET executed_at = now()");
    var first = read("/api/trades/page?limit=1");
    var second = read("/api/trades/page?limit=1&before=" + first.get("next_before").asText());
    var legacy = read("/api/trades");
    assertThat(first.at("/items/0")).isEqualTo(legacy.get(0));
    assertThat(second.at("/items/0")).isEqualTo(legacy.get(1));
    var trade = first.at("/items/0");
    for (var field : List.of("id", "rfq_id", "dealer", "bond_code")) {
      var matches = read("/api/trades/page?search=" + trade.get(field).asText());
      assertThat(matches.get("items")).contains(trade);
    }
  }

  @Test
  void searchIsLiteralAndInvalidLimitsAndCursorsAreRejected() throws Exception {
    for (String path : List.of("/api/rfqs/page", "/api/trades/page")) {
      var empty = read(path + "?search=_");
      assertThat(empty.get("items").isEmpty()).isTrue();
      assertThat(empty.get("next_before").isNull()).isTrue();
      for (String input : List.of("limit=0", "limit=101", "before=invalid")) {
        mvc.perform(get(path + "?" + input).header("X-API-Key", KEY)).andExpect(status().isBadRequest());
      }
    }
  }
}
