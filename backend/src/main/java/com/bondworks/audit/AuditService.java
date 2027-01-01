package com.bondworks.audit;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.UUID;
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

  public List<Map<String, Object>> list(String search, String eventType) {
    String text = search == null ? "" : search.trim().toLowerCase(Locale.ROOT);
    String type = eventType == null || eventType.equals("ALL_EVENTS") ? "" : eventType;
    return withPayloads(jdbc.queryForList("""
        SELECT e.id, e.event_type, e.entity_type, e.entity_id, e.user_id,
               COALESCE(u.name, 'SYSTEM') AS actor, e.payload::text AS payload, e.created_at,
               COALESCE(q.rfq_id, t.rfq_id, CASE WHEN e.entity_type = 'RFQ' THEN e.entity_id END) AS rfq_id
        FROM audit_events e
        LEFT JOIN users u ON u.id = e.user_id
        LEFT JOIN quotes q ON e.entity_type = 'QUOTE' AND e.entity_id = q.id
        LEFT JOIN trades t ON e.entity_type = 'TRADE' AND e.entity_id = t.id
        WHERE (? = '' OR strpos(lower(concat_ws(' ', e.event_type, e.entity_id, e.payload,
               COALESCE(u.name, 'SYSTEM'), e.user_id, q.rfq_id, t.rfq_id)), ?) > 0)
          AND (? = '' OR e.event_type = ?)
        ORDER BY e.event_order DESC
        LIMIT 300
        """, text, text, type, type));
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
