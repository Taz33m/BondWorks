package com.bondworks.audit;

import com.bondworks.common.ApiException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class AuditService {
  private final JdbcTemplate jdbc;
  private final ObjectMapper objectMapper;

  public AuditService(JdbcTemplate jdbc, ObjectMapper objectMapper) {
    this.jdbc = jdbc;
    this.objectMapper = objectMapper;
  }

  public void record(String eventType, String entityType, UUID entityId, UUID userId, Map<String, Object> payload) {
    try {
      jdbc.update("""
          INSERT INTO audit_events (event_type, entity_type, entity_id, user_id, payload)
          VALUES (?, ?, ?, ?, ?::jsonb)
          """, eventType, entityType, entityId, userId, objectMapper.writeValueAsString(payload));
    } catch (Exception ex) {
      throw new IllegalStateException("Unable to record audit event", ex);
    }
  }

  public record Page(List<Map<String, Object>> events, String next_before) {}

  public Page page(String search, String eventType, Long before, int limit) {
    if (limit < 1 || limit > 300 || (before != null && before <= 0)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_AUDIT_PAGE",
          "Use a limit between 1 and 300 and a positive event cursor");
    }
    String text = search == null ? "" : search.trim().toLowerCase(Locale.ROOT);
    String type = eventType == null || eventType.equals("ALL_EVENTS") ? "" : eventType;
    var rows = jdbc.queryForList("""
        SELECT e.id, e.event_order::text AS event_order, e.event_type, e.entity_type, e.entity_id, e.user_id,
               COALESCE(u.name, 'SYSTEM') AS actor, e.payload::text AS payload, e.created_at,
               COALESCE(q.rfq_id, t.rfq_id, CASE WHEN e.entity_type = 'RFQ' THEN e.entity_id END) AS rfq_id
        FROM audit_events e
        LEFT JOIN users u ON u.id = e.user_id
        LEFT JOIN quotes q ON e.entity_type = 'QUOTE' AND e.entity_id = q.id
        LEFT JOIN trades t ON e.entity_type = 'TRADE' AND e.entity_id = t.id
        WHERE (? = '' OR strpos(lower(concat_ws(' ', e.event_type, e.entity_id, e.payload,
               COALESCE(u.name, 'SYSTEM'), e.user_id, q.rfq_id, t.rfq_id)), ?) > 0)
          AND (? = '' OR e.event_type = ?)
          AND e.event_order < COALESCE(?::bigint, 9223372036854775807)
        ORDER BY e.event_order DESC
        LIMIT ?
        """, text, text, type, type, before, limit + 1);
    String next = null;
    if (rows.size() > limit) {
      rows.removeLast();
      next = (String) rows.getLast().get("event_order");
    }
    return new Page(withPayloads(rows), next);
  }

  public List<Map<String, Object>> withPayloads(List<Map<String, Object>> events) {
    for (var event : events) {
      if (event.get("payload") instanceof String payload) {
        try {
          event.put("payload", objectMapper.readTree(payload));
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
          throw new IllegalStateException("Cannot read audit payload", e);
        }
      }
    }
    return events;
  }
}
