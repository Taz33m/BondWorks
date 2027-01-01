package com.bondworks.events;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Service
public class OutboxService {
  private static final Logger log = LoggerFactory.getLogger(OutboxService.class);
  private final JdbcTemplate jdbc;
  private final ObjectMapper objectMapper;
  private final KafkaTemplate<String, String> kafkaTemplate;
  private final boolean kafkaEnabled;

  public OutboxService(
      JdbcTemplate jdbc,
      ObjectMapper objectMapper,
      KafkaTemplate<String, String> kafkaTemplate,
      @Value("${bondworks.kafka-enabled:false}") boolean kafkaEnabled) {
    this.jdbc = jdbc;
    this.objectMapper = objectMapper;
    this.kafkaTemplate = kafkaTemplate;
    this.kafkaEnabled = kafkaEnabled;
  }

  public void enqueue(String topic, UUID key, Map<String, Object> payload) {
    try {
      jdbc.update("""
          INSERT INTO outbox_events (topic, event_key, payload)
          VALUES (?, ?, ?::jsonb)
          """, topic, key.toString(), objectMapper.writeValueAsString(payload));
    } catch (Exception ex) {
      throw new IllegalStateException("Unable to enqueue outbox event", ex);
    }
  }

  @Scheduled(fixedDelay = 1000)
  public void publish() {
    if (!kafkaEnabled) {
      return;
    }
    // Claim a batch atomically. A process that dies before the acknowledgement
    // leaves a time-limited lease, so a future poll can retry delivery.
    List<Map<String, Object>> rows = jdbc.queryForList("""
        WITH due AS (
          SELECT id FROM outbox_events
          WHERE status = 'NEW' AND next_attempt_at <= now()
          ORDER BY created_at, id LIMIT 50 FOR UPDATE SKIP LOCKED
        )
        UPDATE outbox_events e
        SET attempts = attempts + 1, next_attempt_at = now() + interval '5 minutes'
        FROM due WHERE e.id = due.id
        RETURNING e.id, e.topic, e.event_key, e.payload::text AS payload, e.attempts
        """);
    for (var row : rows) {
      UUID id = (UUID) row.get("id");
      int attempt = (int) row.get("attempts");
      try {
        kafkaTemplate.send((String) row.get("topic"), (String) row.get("event_key"), (String) row.get("payload"))
            .whenComplete((result, error) -> finish(id, attempt, error));
      } catch (RuntimeException error) {
        finish(id, attempt, error);
      }
    }
  }

  private void finish(UUID id, int attempt, Throwable error) {
    try {
      if (error == null) {
        jdbc.update("""
            UPDATE outbox_events SET status = 'PUBLISHED', published_at = now()
            WHERE id = ? AND attempts = ? AND status = 'NEW'
            """, id, attempt);
      } else {
        log.warn("Delivery of outbox event {} failed on attempt {}: {}", id, attempt, error.toString());
        jdbc.update("""
            UPDATE outbox_events SET next_attempt_at = now() + least(attempts, 60) * interval '1 second'
            WHERE id = ? AND attempts = ? AND status = 'NEW'
            """, id, attempt);
      }
    } catch (RuntimeException failure) {
      log.error("Cannot update outbox event {}. Its lease will expire.", id, failure);
    }
  }
}
