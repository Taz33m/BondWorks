package com.bondworks.execution;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class ExecutionKeyRetention {
  private final JdbcTemplate jdbc;

  public ExecutionKeyRetention(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  /** The selection and delete are one statement. A concurrent replay or renewal holds the row lock. */
  @Scheduled(initialDelay = 60000, fixedDelay = 60000)
  public int purgeExpiredResponses() {
    return jdbc.update("""
        WITH expired AS (
          SELECT id FROM idempotency_keys
          WHERE status = 'COMPLETED' AND expires_at <= statement_timestamp()
          ORDER BY expires_at, id LIMIT 500 FOR UPDATE SKIP LOCKED
        )
        DELETE FROM idempotency_keys k USING expired e WHERE k.id = e.id
        """);
  }
}
