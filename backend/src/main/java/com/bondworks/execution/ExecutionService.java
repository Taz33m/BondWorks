package com.bondworks.execution;

import com.bondworks.analytics.AnalyticsService;
import com.bondworks.audit.AuditService;
import com.bondworks.auth.AuthContext;
import com.bondworks.auth.CurrentUser;
import com.bondworks.cache.QuoteBoardCacheService;
import com.bondworks.common.AfterCommit;
import com.bondworks.common.ApiException;
import com.bondworks.events.OutboxService;
import com.bondworks.quotes.QuoteExpiry;
import com.bondworks.rfq.RfqGuard;
import com.bondworks.websocket.RfqMessagingService;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ExecutionService {
  private final JdbcTemplate jdbc;
  private final RfqGuard guard;
  private final QuoteExpiry quoteExpiry;
  private final ObjectMapper objectMapper;
  private final AnalyticsService analyticsService;
  private final ExecutionEvidence evidence;
  private final AuditService auditService;
  private final OutboxService outboxService;
  private final RfqMessagingService messagingService;
  private final QuoteBoardCacheService quoteBoardCacheService;

  public ExecutionService(
      JdbcTemplate jdbc,
      RfqGuard guard,
      QuoteExpiry quoteExpiry,
      ObjectMapper objectMapper,
      AnalyticsService analyticsService,
      ExecutionEvidence evidence,
      AuditService auditService,
      OutboxService outboxService,
      RfqMessagingService messagingService,
      QuoteBoardCacheService quoteBoardCacheService) {
    this.jdbc = jdbc;
    this.guard = guard;
    this.quoteExpiry = quoteExpiry;
    this.objectMapper = objectMapper;
    this.analyticsService = analyticsService;
    this.evidence = evidence;
    this.auditService = auditService;
    this.outboxService = outboxService;
    this.messagingService = messagingService;
    this.quoteBoardCacheService = quoteBoardCacheService;
  }

  @Transactional
  public ExecutionResult execute(UUID rfqId, String idempotencyKey, Map<String, Object> request) {
    CurrentUser user = AuthContext.require();
    if (idempotencyKey == null || idempotencyKey.isBlank()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "IDEMPOTENCY_KEY_REQUIRED", "Execution requires Idempotency-Key");
    }
    String endpoint = "POST /api/rfqs/" + rfqId + "/execute";
    String requestHash = requestHash(request);
    int inserted = jdbc.update("""
        INSERT INTO idempotency_keys (user_id, endpoint, idempotency_key, request_hash, status, expires_at)
        VALUES (?, ?, ?, ?, 'PROCESSING', now() + interval '24 hours')
        ON CONFLICT (user_id, endpoint, idempotency_key) DO UPDATE
        SET request_hash = excluded.request_hash, status = 'PROCESSING', response_body = NULL,
            http_status = NULL, created_at = now(), expires_at = excluded.expires_at
        WHERE idempotency_keys.expires_at <= now()
        """, user.id(), endpoint, idempotencyKey, requestHash);
    if (inserted == 0) {
      return replayOrCollision(user.id(), endpoint, idempotencyKey, requestHash);
    }

    // An exception rolls the key back together with the trade.
    Map<String, Object> body = executeLocked(rfqId, request, user);
    try {
      jdbc.update("""
          UPDATE idempotency_keys
          SET response_body = ?::jsonb, http_status = 200, status = 'COMPLETED'
          WHERE user_id = ? AND endpoint = ? AND idempotency_key = ?
          """, objectMapper.writeValueAsString(body), user.id(), endpoint, idempotencyKey);
    } catch (com.fasterxml.jackson.core.JsonProcessingException ex) {
      throw new IllegalStateException("Unable to serialize execution response", ex);
    }
    AfterCommit.run(() -> quoteBoardCacheService.clearBoard(rfqId));
    AfterCommit.run(() -> quoteBoardCacheService.cacheIdempotentResponse(user.id(), endpoint, idempotencyKey, body));
    return new ExecutionResult(200, body);
  }

  private Map<String, Object> executeLocked(UUID rfqId, Map<String, Object> request, CurrentUser user) {
    UUID quoteId = requiredQuoteId(request.get("quote_id"));
    var rfq = guard.lock(rfqId, user);
    if ("CANCELLED".equals(rfq.get("status"))) {
      throw new ApiException(HttpStatus.CONFLICT, "RFQ_CANCELLED", "RFQ is cancelled");
    }

    Map<String, Object> selected = lockQuote(rfqId, quoteId);
    if (!"ACTIVE".equals(selected.get("status"))) {
      throw new ApiException(HttpStatus.CONFLICT, "QUOTE_INACTIVE", "Quote is not active");
    }
    List<Map<String, Object>> rankedQuotes = rankedExecutableQuotes(rfqId, String.valueOf(rfq.get("side")));
    int rank = selectedRank(rankedQuotes, quoteId);
    if (rank == -1) {
      throw new ApiException(HttpStatus.CONFLICT, "QUOTE_EXPIRED", "Quote is expired");
    }
    Map<String, Object> bestQuote = rankedQuotes.getFirst();
    if (request.containsKey("expected_best_quote_id")
        && !bestQuote.get("id").toString().equals(request.get("expected_best_quote_id"))) {
      throw new ApiException(HttpStatus.CONFLICT, "BEST_QUOTE_CHANGED",
          "The best quote changed. Review the latest prices before executing.");
    }
    boolean selectedBest = rank == 1;
    String reasonCode = stringOrNull(request.get("reason_code"));
    String reasonText = stringOrNull(request.get("reason_text"));
    if (!selectedBest && (reasonCode == null || reasonCode.isBlank())) {
      throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "BEST_EXECUTION_RATIONALE_REQUIRED", "A best-execution rationale is required when executing a non-best quote");
    }

    // Ranking and execution share one database timestamp. This is the moment
    // at which the locked RFQ and selected quote were both executable.
    UUID tradeId = jdbc.queryForObject("""
        INSERT INTO trades (rfq_id, quote_id, bond_id, dealer_id, user_id, side, quantity, execution_price, execution_yield, settlement_date, executed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING id
        """, UUID.class,
        rfqId,
        quoteId,
        rfq.get("bond_id"),
        selected.get("dealer_id"),
        user.id(),
        rfq.get("side"),
        rfq.get("quantity"),
        selected.get("price"),
        selected.get("yield_value"),
        rfq.get("settlement_date"), bestQuote.get("decision_time"));

    quoteExpiry.expireThrough(rfqId, (Timestamp) bestQuote.get("decision_time"));
    jdbc.update("UPDATE rfqs SET status = 'EXECUTED' WHERE id = ?", rfqId);
    jdbc.update("UPDATE quotes SET status = 'EXECUTED' WHERE id = ?", quoteId);
    jdbc.update("UPDATE quotes SET status = 'INACTIVE' WHERE rfq_id = ? AND id <> ? AND status = 'ACTIVE'", rfqId, quoteId);

    guard.clearSchedule(rfqId);
    if (!selectedBest) {
      jdbc.update("""
          INSERT INTO execution_rationales (trade_id, selected_quote_id, best_quote_id, reason_code, reason_text, created_by)
          VALUES (?, ?, ?, ?, ?, ?)
          """, tradeId, quoteId, bestQuote.get("id"), reasonCode, reasonText, user.id());
      auditService.record("BEST_EXECUTION_RATIONALE_SUBMITTED", "TRADE", tradeId, user.id(), Map.of(
          "selected_quote_id", quoteId,
          "best_quote_id", bestQuote.get("id"),
          "reason_code", reasonCode,
          "reason_text", reasonText == null ? "" : reasonText));
    }

    auditService.record("QUOTE_EXECUTED", "QUOTE", quoteId, user.id(), Map.of(
        "rfq_id", rfqId, "trade_id", tradeId, "price", selected.get("price"), "rank", rank));
    auditService.record("TRADE_CREATED", "TRADE", tradeId, user.id(), Map.of(
        "rfq_id", rfqId, "quote_id", quoteId, "dealer_id", selected.get("dealer_id")));
    outboxService.enqueue("trade.executed", tradeId, Map.of("trade_id", tradeId, "rfq_id", rfqId, "quote_id", quoteId));
    Map<String, Object> analytics = analyticsService.generate(tradeId, rankedQuotes, rank);
    evidence.capture(tradeId, rankedQuotes, analytics);
    AfterCommit.run(() -> messagingService.status(rfqId, Map.of("event_type", "QUOTE_EXECUTED", "rfq_id", rfqId, "quote_id", quoteId, "trade_id", tradeId, "status", "EXECUTED")));

    Map<String, Object> response = new LinkedHashMap<>();
    response.put("trade_id", tradeId);
    response.put("rfq_id", rfqId);
    response.put("status", "EXECUTED");
    response.put("execution_price", selected.get("price"));
    response.put("execution_yield", selected.get("yield_value"));
    response.put("dealer_id", selected.get("dealer_id"));
    response.put("dealer", selected.get("dealer"));
    response.put("selected_quote_rank", rank);
    response.put("analytics", analytics);
    return response;
  }

  private ExecutionResult replayOrCollision(UUID userId, String endpoint, String key, String requestHash) {
    Map<String, Object> row = jdbc.queryForList("""
        SELECT request_hash, response_body::text AS response_body, http_status, status
        FROM idempotency_keys
        WHERE user_id = ? AND endpoint = ? AND idempotency_key = ?
        """, userId, endpoint, key).getFirst();
    if (!requestHash.equals(String.valueOf(row.get("request_hash")))) {
      throw new ApiException(HttpStatus.CONFLICT, "IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_REQUEST", "Idempotency key was reused with a different request");
    }
    if (row.get("response_body") == null) {
      throw new ApiException(HttpStatus.CONFLICT, "IDEMPOTENCY_REQUEST_IN_PROGRESS", "A matching execution request is still processing");
    }
    try {
      Map<String, Object> body = objectMapper.readValue(String.valueOf(row.get("response_body")), new TypeReference<>() {});
      return new ExecutionResult(((Number) row.get("http_status")).intValue(), body);
    } catch (Exception ex) {
      throw new IllegalStateException("Unable to replay idempotent response", ex);
    }
  }

  private Map<String, Object> lockQuote(UUID rfqId, UUID quoteId) {
    List<Map<String, Object>> rows = jdbc.queryForList("""
        SELECT q.*, d.code AS dealer
        FROM quotes q
        JOIN dealers d ON d.id = q.dealer_id
        WHERE q.id = ? AND q.rfq_id = ?
        FOR UPDATE OF q
        """, quoteId, rfqId);
    if (rows.isEmpty()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "QUOTE_RFQ_MISMATCH", "Quote does not belong to RFQ");
    }
    return rows.getFirst();
  }

  private List<Map<String, Object>> rankedExecutableQuotes(UUID rfqId, String side) {
    return jdbc.queryForList("""
        SELECT q.*, d.code AS dealer, statement_timestamp() AS decision_time
        FROM quotes q
        JOIN dealers d ON d.id = q.dealer_id
        JOIN rfqs r ON r.id = q.rfq_id
        WHERE q.rfq_id = ? AND q.status = 'ACTIVE' AND LEAST(r.expires_at, q.expires_at) > statement_timestamp()
        ORDER BY CASE WHEN ? = 'SELL' THEN -q.price ELSE q.price END, q.received_at, d.code, q.id
        """, rfqId, side);
  }

  private int selectedRank(List<Map<String, Object>> rankedQuotes, UUID quoteId) {
    for (int i = 0; i < rankedQuotes.size(); i++) {
      if (rankedQuotes.get(i).get("id").equals(quoteId)) {
        return i + 1;
      }
    }
    return -1;
  }

  private String requestHash(Map<String, Object> request) {
    try {
      Map<String, Object> stable = new LinkedHashMap<>();
      stable.put("quote_id", request.get("quote_id"));
      stable.put("reason_code", request.get("reason_code"));
      stable.put("reason_text", request.get("reason_text"));
      if (request.containsKey("expected_best_quote_id")) {
        stable.put("expected_best_quote_id", request.get("expected_best_quote_id"));
      }
      byte[] bytes = objectMapper.writeValueAsBytes(stable);
      byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
      StringBuilder sb = new StringBuilder();
      for (byte b : digest) sb.append(String.format("%02x", b));
      return sb.toString();
    } catch (Exception ex) {
      throw new IllegalStateException("Unable to hash execution request", ex);
    }
  }

  private String stringOrNull(Object value) {
    if (value == null) return null;
    String text = String.valueOf(value);
    return text.equals("null") ? null : text;
  }

  private UUID requiredQuoteId(Object value) {
    String text = stringOrNull(value);
    if (text == null || text.isBlank()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "QUOTE_ID_REQUIRED", "Execution requires quote_id");
    }
    try {
      return UUID.fromString(text);
    } catch (IllegalArgumentException ex) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_QUOTE_ID", "quote_id must be a UUID");
    }
  }

  public record ExecutionResult(int status, Map<String, Object> body) {}
}
