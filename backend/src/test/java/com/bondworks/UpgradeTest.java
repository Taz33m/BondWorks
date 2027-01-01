package com.bondworks;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

class UpgradeTest extends PostgresWorkflow {
  @Autowired DataSource dataSource;

  @Test
  void upgradeFromEvidenceV1PreservesLocalPrintsAndStoredResponses() {
    // Keep the application's test schema running independently at the current version.
    String schema = "legacy_" + UUID.randomUUID().toString().replace("-", "");
    jdbc.execute("CREATE SCHEMA " + schema);
    try {
      Flyway.configure().dataSource(dataSource).schemas(schema).defaultSchema(schema).target("10").load().migrate();
      jdbc.update("""
          INSERT INTO %1$s.market_prints (bond_id, price, quantity, side, printed_at, source)
          SELECT id, 99.875, 1000000, 'SELL', now(), 'LOCAL' FROM %1$s.bonds WHERE code = 'TX-2033'
          """.formatted(schema));
      jdbc.update("""
          INSERT INTO %1$s.execution_evidence (trade_id, document)
          SELECT id, jsonb_build_object('trade_id', id, 'schema_version', 1,
              'quotes', jsonb_build_array(jsonb_build_object('id', quote_id, 'price', execution_price)))
          FROM %1$s.trades ORDER BY id LIMIT 1
          """.formatted(schema));
      jdbc.update("""
          INSERT INTO %1$s.idempotency_keys
              (user_id, endpoint, idempotency_key, request_hash, response_body, http_status, status, expires_at)
          SELECT user_id, 'POST /api/rfqs/' || rfq_id || '/execute', 'legacy', 'fixture',
                 jsonb_build_object('trade_id', id, 'execution_price', execution_price),
                 200, 'COMPLETED', now() + interval '24 hours'
          FROM %1$s.trades ORDER BY id LIMIT 1
          """.formatted(schema));
      var evidence = "SELECT document::text FROM " + schema + ".execution_evidence";
      var retry = "SELECT row_to_json(k)::text FROM " + schema + ".idempotency_keys k";
      var localTape = """
          SELECT row_to_json(p)::text FROM %1$s.market_prints p
          JOIN %1$s.bonds b ON b.id = p.bond_id WHERE b.code = 'TX-2033'
          """.formatted(schema);
      var original = jdbc.queryForObject(evidence, String.class);
      var originalKey = jdbc.queryForObject(retry, String.class);
      var imported = jdbc.queryForObject(localTape, String.class);

      var current = Flyway.configure().dataSource(dataSource).schemas(schema).defaultSchema(schema).load();
      current.migrate();
      assertThat(current.migrate().migrationsExecuted).isZero();
      assertThat(jdbc.queryForObject(evidence, String.class)).isEqualTo(original);
      assertThat(jdbc.queryForObject(retry, String.class)).isEqualTo(originalKey);
      assertThat(jdbc.queryForObject(localTape, String.class)).isEqualTo(imported);
      assertThat(jdbc.queryForObject("SELECT count(DISTINCT bond_id) FROM " + schema + ".market_prints",
          Integer.class)).isEqualTo(25);
      assertThat(jdbc.queryForObject("SELECT count(*) FROM " + schema
          + ".execution_analytics WHERE tape_window IS NOT NULL", Integer.class)).isZero();
      assertThat(jdbc.queryForObject("SELECT sum(wins) FROM " + schema + ".dealer_activity",
          Integer.class)).isEqualTo(2);
    } finally {
      jdbc.execute("DROP SCHEMA " + schema + " CASCADE");
    }
  }
}
