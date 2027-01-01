package com.bondworks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.bondworks.cache.QuoteBoardCacheService;
import com.bondworks.marketdata.MarketDataService;
import com.bondworks.quotes.DealerSimulator;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest(properties = {
    "spring.datasource.url=${BONDWORKS_TEST_DATABASE_URL:jdbc:tc:postgresql:16-alpine:///bondworks_test}",
    "bondworks.demo-api-key=demo-bondworks-local-key",
    "bondworks.kafka-enabled=false"
})
@AutoConfigureMockMvc
abstract class PostgresWorkflow {
  protected static final String KEY = "demo-bondworks-local-key";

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

  protected List<String> eventTypes(UUID rfq) throws Exception {
    JsonNode events = read("/api/event-replay/rfqs/" + rfq).get("events");
    for (int i = 0; i < events.size(); i++) {
      assertThat(events.get(i).get("sequence").asInt()).isEqualTo(i + 1);
    }
    return events.findValuesAsText("event_type");
  }

  protected JsonNode read(String path) throws Exception {
    var response = mvc.perform(get(path).header("X-API-Key", KEY))
        .andExpect(status().isOk()).andReturn().getResponse();
    return json.readTree(response.getContentAsString());
  }

  protected UUID openRfq(String bond, String side, List<String> dealers) throws Exception {
    return openRfq(bond, side, dealers, 5_000_000);
  }

  protected UUID openRfq(String bond, String side, List<String> dealers, long quantity) throws Exception {
    var response = mvc.perform(post("/api/rfqs").header("X-API-Key", KEY)
        .contentType(MediaType.APPLICATION_JSON)
        .content(json.writeValueAsBytes(Map.of(
            "bond_code", bond, "side", side, "quantity", quantity, "dealer_codes", dealers))))
        .andExpect(status().isOk()).andReturn().getResponse();
    return UUID.fromString(json.readTree(response.getContentAsString()).get("id").asText());
  }

  protected List<UUID> quotes(UUID rfq) {
    return jdbc.queryForList("SELECT id FROM quotes WHERE rfq_id = ? ORDER BY price", UUID.class, rfq);
  }

  protected MockHttpServletResponse execute(UUID rfq, UUID quote, String key) throws Exception {
    return mvc.perform(post("/api/rfqs/{id}/execute", rfq).header("X-API-Key", KEY)
        .header("Idempotency-Key", key).contentType(MediaType.APPLICATION_JSON)
        .content("""
            {"quote_id":"%s","reason_code":"SETTLEMENT_RELIABILITY"}
            """.formatted(quote))).andReturn().getResponse();
  }
}
