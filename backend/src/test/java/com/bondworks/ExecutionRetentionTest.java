package com.bondworks;

import static java.util.concurrent.TimeUnit.SECONDS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.bondworks.execution.ExecutionKeyRetention;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.annotation.Transactional;

class ExecutionRetentionTest extends PostgresWorkflow {
  @Autowired ExecutionKeyRetention retention;

  @Test
  @Transactional
  void cleanupIsBoundedAndSkipsFreshAndProcessingKeys() {
    jdbc.update("""
        INSERT INTO idempotency_keys (user_id, endpoint, idempotency_key, request_hash, status, expires_at)
        SELECT u.id, 'retention-test', i::text, 'test',
               CASE WHEN i = 502 THEN 'PROCESSING' ELSE 'COMPLETED' END,
               CASE WHEN i = 503 THEN now() + interval '1 hour' ELSE now() - interval '1 hour' END
        FROM users u CROSS JOIN generate_series(1, 503) i WHERE u.email = 'trader@demo.com'
        """);
    assertThat(retention.purgeExpiredResponses()).isEqualTo(500);
    assertThat(retention.purgeExpiredResponses()).isOne();
    assertThat(retention.purgeExpiredResponses()).isZero();
    assertThat(jdbc.queryForList("SELECT idempotency_key FROM idempotency_keys WHERE endpoint='retention-test'",
        String.class)).containsExactlyInAnyOrder("502", "503");
  }

  @Test
  void expiryOfTheReplayWindowNeverReopensAFilledRequest() throws Exception {
    var rfq = openRfq("UST-10Y-2036", "BUY", List.of("JPM"));
    await().atMost(10, SECONDS).until(() -> quotes(rfq).size() == 1);
    var quote = quotes(rfq).getFirst();
    var result = execute(rfq, quote, "retention");
    assertThat(result.getStatus()).isEqualTo(200);
    String trade = json.readTree(result.getContentAsString()).get("trade_id").asText();
    var snapshot = read("/api/trades/" + trade + "/evidence");
    String endpoint = "POST /api/rfqs/" + rfq + "/execute";
    transactions.executeWithoutResult(tx -> {
      jdbc.update("UPDATE idempotency_keys SET expires_at = now() WHERE endpoint = ?", endpoint);
      assertThat(retention.purgeExpiredResponses()).isOne();
    });
    var retry = execute(rfq, quote, "retention");
    assertThat(retry.getStatus()).isEqualTo(409);
    assertThat(json.readTree(retry.getContentAsString()).get("code").asText()).isEqualTo("RFQ_ALREADY_EXECUTED");
    assertThat(read("/api/trades/" + trade + "/evidence")).isEqualTo(snapshot);
    assertThat(eventTypes(rfq)).containsOnlyOnce("TRADE_CREATED");
  }
}
