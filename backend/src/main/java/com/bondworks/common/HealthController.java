package com.bondworks.common;

import java.time.Instant;
import java.util.Map;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {
  private final JdbcTemplate jdbc;

  public HealthController(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  @GetMapping("/ready")
  ResponseEntity<Map<String, String>> ready() {
    try {
      jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM rfqs)", Boolean.class);
      return ResponseEntity.ok(Map.of("status", "UP"));
    } catch (DataAccessException ex) {
      return ResponseEntity.status(503).body(Map.of("status", "DOWN"));
    }
  }

  @GetMapping({"/health", "/actuator/health"})
  Map<String, Object> health() {
    return Map.of(
        "status", "UP",
        "service", "bondworks-lite",
        "timestamp", Instant.now());
  }
}
