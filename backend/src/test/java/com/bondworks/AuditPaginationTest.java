package com.bondworks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashSet;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.annotation.Transactional;

class AuditPaginationTest extends PostgresWorkflow {
  @Test
  @Transactional
  void allFilteredEventsAreReachableAcrossNewWritesAndTiedTimestamps() throws Exception {
    UUID id = UUID.randomUUID();
    jdbc.update("""
        INSERT INTO audit_events (event_type, entity_type, entity_id, payload, created_at)
        SELECT CASE WHEN i = 302 THEN 'OTHER_EVENT' ELSE 'RFQ_CREATED' END,
               'RFQ', ?::uuid, jsonb_build_object('position', i), now()
        FROM generate_series(1, 302) i
        """, id);
    String filter = "search=" + id + "&event_type=RFQ_CREATED";
    assertThat(read("/api/audit-events?" + filter).size()).isEqualTo(300);
    String path = "/api/audit-events/page?" + filter + "&limit=100";
    var page = read(path);
    jdbc.update("INSERT INTO audit_events (event_type, entity_type, entity_id) VALUES ('RFQ_CREATED', 'RFQ', ?)", id);
    var seen = new HashSet<String>();
    int position = 301;
    while (true) {
      for (var event : page.get("events")) {
        assertThat(seen.add(event.get("id").asText())).isTrue();
        assertThat(event.at("/payload/position").asInt()).isEqualTo(position--);
      }
      if (page.get("next_before").isNull()) break;
      assertThat(page.get("next_before").isTextual()).isTrue();
      assertThat(page.get("next_before")).isEqualTo(page.at("/events/99/event_order"));
      page = read(path + "&before=" + page.get("next_before").asText());
    }
    assertThat(seen).hasSize(301);
    assertThat(page.get("events").size()).isOne();
  }

  @Test
  void invalidPageRequestsAreRejected() throws Exception {
    for (String query : new String[]{"limit=0", "limit=301", "before=0", "before=abc"}) {
      mvc.perform(get("/api/audit-events/page?" + query).header("X-API-Key", KEY)).andExpect(status().isBadRequest());
    }
  }
}
