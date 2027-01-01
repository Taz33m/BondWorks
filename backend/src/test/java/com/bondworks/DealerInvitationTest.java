package com.bondworks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.transaction.annotation.Transactional;

@Transactional
class DealerInvitationTest extends PostgresWorkflow {
  @Test
  void mixedAliasesAreInvitedOnceWithDueTimesOnTheSameClock() throws Exception {
    String citi = jdbc.queryForObject("SELECT id::text FROM dealers WHERE code = 'CITI'", String.class);
    UUID rfq = openRfq("UST-10Y-2036", "BUY",
        List.of(" citi ", citi.toUpperCase(Locale.ROOT), "CITI", " jpm", "barc", "db"));
    assertThat(read("/api/rfqs/" + rfq).get("dealers").findValuesAsText("code"))
        .containsExactly("BARC", "CITI", "DB", "JPM");
    var plans = jdbc.queryForMap("""
        SELECT count(*) FILTER (WHERE response_due_at IS NULL) AS silent,
               count(DISTINCT response_due_at - interval '1 millisecond' * CASE d.code
                 WHEN 'BARC' THEN 4800 WHEN 'JPM' THEN 286 WHEN 'CITI' THEN 412 END) AS starts,
               count(response_due_at) AS scheduled
        FROM rfq_dealers rd JOIN dealers d ON d.id = rd.dealer_id WHERE rd.rfq_id = ?
        """, rfq);
    assertThat(plans).containsEntry("silent", 1L).containsEntry("starts", 1L).containsEntry("scheduled", 3L);
  }

  @Test
  void malformedOrUnresolvedAliasesLeaveNoPartialRequest() throws Exception {
    var before = jdbc.queryForObject("SELECT count(*) FROM rfqs", Integer.class);
    for (String bad : List.of("null", "12", "\" \"", "\"MISSING\"")) {
      mvc.perform(post("/api/rfqs").header("X-API-Key", KEY).contentType(MediaType.APPLICATION_JSON)
          .content("""
              {"bond_code":"UST-10Y-2036","quantity":1,"dealer_codes":["JPM",%s]}
              """.formatted(bad)))
          .andExpect(status().isBadRequest())
          .andExpect(jsonPath("$.code").value(bad.contains("MISSING") ? "UNKNOWN_DEALER" : "INVALID_DEALERS"));
    }
    assertThat(jdbc.queryForObject("SELECT count(*) FROM rfqs", Integer.class)).isEqualTo(before);
  }
}
