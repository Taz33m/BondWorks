package com.bondworks.rfq;

import com.bondworks.auth.CurrentUser;
import com.bondworks.common.ApiException;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
public class RfqGuard {
  private final JdbcTemplate jdbc;

  public RfqGuard(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  public void clearSchedule(UUID rfqId) {
    jdbc.update("UPDATE rfq_dealers SET response_due_at = NULL WHERE rfq_id = ? AND response_due_at IS NOT NULL", rfqId);
  }

  /** Call in a transaction, always before locking a quote. */
  public Map<String, Object> lock(UUID id, CurrentUser user) {
    var rows = jdbc.queryForList("""
        SELECT * FROM rfqs WHERE id = ? AND (user_id = ? OR ?) FOR UPDATE
        """, id, user.id(), "ADMIN".equals(user.role()));
    if (rows.isEmpty()) {
      throw new ApiException(HttpStatus.NOT_FOUND, "RFQ_NOT_FOUND", "RFQ not found");
    }
    var rfq = rows.getFirst();
    if ("EXECUTED".equals(rfq.get("status"))) {
      throw new ApiException(HttpStatus.CONFLICT, "RFQ_ALREADY_EXECUTED", "RFQ is already executed");
    }
    // now() is fixed at transaction start, possibly before a long lock wait.
    if (!"CANCELLED".equals(rfq.get("status")) && ("EXPIRED".equals(rfq.get("status")) ||
        jdbc.queryForObject("SELECT expires_at <= statement_timestamp() FROM rfqs WHERE id = ?", Boolean.class, id))) {
      throw new ApiException(HttpStatus.CONFLICT, "RFQ_EXPIRED", "RFQ is expired");
    }
    return rfq;
  }
}
