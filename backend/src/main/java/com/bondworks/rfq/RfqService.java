package com.bondworks.rfq;

import com.bondworks.audit.AuditService;
import com.bondworks.auth.AuthContext;
import com.bondworks.auth.CurrentUser;
import com.bondworks.bonds.BondService;
import com.bondworks.cache.QuoteBoardCacheService;
import com.bondworks.common.AfterCommit;
import com.bondworks.common.ApiException;
import com.bondworks.common.HistoryPage;
import com.bondworks.events.OutboxService;
import com.bondworks.quotes.DealerSimulator;
import com.bondworks.quotes.QuoteExpiry;
import com.bondworks.websocket.RfqMessagingService;
import java.math.BigDecimal;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RfqService {
  private final JdbcTemplate jdbc;
  private final RfqGuard guard;
  private final QuoteExpiry quoteExpiry;
  private final BondService bondService;
  private final AuditService auditService;
  private final OutboxService outboxService;
  private final DealerSimulator dealerSimulator;
  private final RfqMessagingService messagingService;
  private final QuoteBoardCacheService quoteBoardCacheService;

  public RfqService(
      JdbcTemplate jdbc,
      RfqGuard guard,
      QuoteExpiry quoteExpiry,
      BondService bondService,
      AuditService auditService,
      OutboxService outboxService,
      DealerSimulator dealerSimulator,
      RfqMessagingService messagingService,
      QuoteBoardCacheService quoteBoardCacheService) {
    this.jdbc = jdbc;
    this.guard = guard;
    this.quoteExpiry = quoteExpiry;
    this.bondService = bondService;
    this.auditService = auditService;
    this.outboxService = outboxService;
    this.dealerSimulator = dealerSimulator;
    this.messagingService = messagingService;
    this.quoteBoardCacheService = quoteBoardCacheService;
  }

  @Transactional
  public Map<String, Object> create(Map<String, Object> request) {
    CurrentUser user = AuthContext.require();
    Object bondIdentifier = request.get("bond_id");
    if (isBlankish(bondIdentifier)) {
      bondIdentifier = request.get("bond_code");
    }
    if (isBlankish(bondIdentifier)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "BOND_REQUIRED", "RFQ requires bond_id or bond_code");
    }
    UUID bondId = bondService.resolveId(String.valueOf(bondIdentifier));
    String side = RfqInput.side(request.getOrDefault("side", "BUY"));
    BigDecimal quantity = RfqInput.quantity(request.get("quantity"));
    int tif = RfqInput.timeInForce(request.getOrDefault("time_in_force_seconds", 30));
    LocalDate settlementDate = RfqInput.settlement(request.getOrDefault("settlement_date", LocalDate.now().plusDays(1)));
    List<UUID> dealerIds = resolveDealerIds(request.get("dealer_ids"), request.get("dealer_codes"));
    if (dealerIds.isEmpty()) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "NO_DEALERS", "At least one dealer is required");
    }

    UUID rfqId = jdbc.queryForObject("""
        INSERT INTO rfqs (user_id, bond_id, side, quantity, status, time_in_force_seconds, settlement_date, expires_at)
        VALUES (?, ?, ?, ?, 'OPEN', ?, ?, now() + (? * interval '1 second'))
        RETURNING id
        """, UUID.class, user.id(), bondId, side, quantity, tif, Date.valueOf(settlementDate), tif);

    jdbc.update("""
        INSERT INTO rfq_dealers (rfq_id, dealer_id, status)
        SELECT ?, id, 'SENT' FROM unnest(?::uuid[]) AS invited(id)
        """, rfqId, dealerIds.toArray(UUID[]::new));

    auditService.record("RFQ_CREATED", "RFQ", rfqId, user.id(), Map.of(
        "bond_id", bondId, "side", side, "quantity", quantity, "time_in_force_seconds", tif));
    auditService.record("RFQ_SENT_TO_DEALERS", "RFQ", rfqId, user.id(), Map.of("dealer_count", dealerIds.size()));
    outboxService.enqueue("rfq.created", rfqId, Map.of("rfq_id", rfqId, "bond_id", bondId, "side", side, "quantity", quantity));
    dealerSimulator.planResponses(rfqId);
    AfterCommit.run(() -> messagingService.status(rfqId, Map.of("event_type", "RFQ_OPENED", "rfq_id", rfqId, "status", "OPEN")));
    AfterCommit.run(() -> quoteBoardCacheService.cacheRfq(rfqId, "OPEN", tif));
    return get(rfqId);
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public Map<String, Object> board(UUID rfqId) {
    var board = get(rfqId);
    board.put("quotes", quotes(rfqId, (Timestamp) board.get("as_of")));
    return board;
  }

  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public Map<String, Object> get(UUID rfqId) {
    List<Map<String, Object>> rows = jdbc.queryForList("""
        SELECT r.id, r.side, r.quantity, statement_timestamp() AS as_of,
               CASE WHEN r.status IN ('OPEN','QUOTING') AND r.expires_at <= statement_timestamp()
                    THEN 'EXPIRED' ELSE r.status END AS status,
               r.time_in_force_seconds, r.settlement_date,
               (SELECT t.id FROM trades t WHERE t.rfq_id = r.id) AS trade_id,
               r.created_at, r.expires_at,
               b.id AS bond_id, b.code AS bond_code, b.ticker, b.issuer, b.sector, b.rating,
               b.mid_price, b.mid_yield
        FROM rfqs r
        JOIN bonds b ON b.id = r.bond_id
        WHERE r.id = ?
        """, rfqId);
    if (rows.isEmpty()) {
      throw new ApiException(HttpStatus.NOT_FOUND, "RFQ_NOT_FOUND", "RFQ not found");
    }
    Map<String, Object> rfq = rows.getFirst();
    rfq.put("dealers", dealers(rfqId));
    return rfq;
  }

  public HistoryPage history(String search, UUID before, int limit) {
    var rows = jdbc.queryForList("""
        SELECT r.id, r.side, r.quantity,
               CASE WHEN r.status IN ('OPEN','QUOTING') AND r.expires_at <= statement_timestamp()
                    THEN 'EXPIRED' ELSE r.status END AS status,
               r.created_at, r.expires_at,
               b.code AS bond_code, b.ticker,
               (SELECT q.price FROM quotes q WHERE q.rfq_id = r.id
                 AND ((r.status IN ('OPEN','QUOTING') AND r.expires_at > statement_timestamp()
                       AND q.status = 'ACTIVE' AND q.expires_at > statement_timestamp())
                   OR (r.status = 'EXECUTED' AND q.id IN (
                     SELECT a.best_quote_id FROM execution_analytics a JOIN trades t ON t.id = a.trade_id WHERE t.rfq_id = r.id)))
                 ORDER BY
                 CASE WHEN r.side = 'BUY' THEN q.price END ASC,
                 CASE WHEN r.side = 'SELL' THEN q.price END DESC
                LIMIT 1) AS best_price
        FROM rfqs r
        JOIN bonds b ON b.id = r.bond_id
        WHERE (?::uuid IS NULL OR (r.created_at, r.id) < (SELECT created_at, id FROM rfqs WHERE id = ?))
          AND (? = '' OR strpos(lower(concat_ws(' ', r.id, b.code, b.ticker, b.issuer, r.side)), lower(?)) > 0)
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT ?
        """, before, before, search.strip(), search.strip(), HistoryPage.fetchSize(limit));
    return HistoryPage.of(rows, limit);
  }

  public List<Map<String, Object>> dealers(UUID rfqId) {
    return jdbc.queryForList("""
        SELECT d.id, d.code, d.name, rd.status
        FROM rfq_dealers rd
        JOIN dealers d ON d.id = rd.dealer_id
        WHERE rd.rfq_id = ?
        ORDER BY d.code
        """, rfqId);
  }

  public List<Map<String, Object>> quotes(UUID rfqId) {
    return quotes(rfqId, null);
  }

  private List<Map<String, Object>> quotes(UUID rfqId, Timestamp asOf) {
    return jdbc.queryForList("""
        SELECT q.id, q.rfq_id, q.side, q.price, q.yield_value, q.spread_bps, q.quantity,
               CASE WHEN q.status = 'ACTIVE' AND LEAST(r.expires_at, q.expires_at) <= COALESCE(?::timestamptz, statement_timestamp()) THEN 'EXPIRED'
                    ELSE q.status END AS status, q.received_at, q.expires_at, q.latency_ms, q.response_latency_ms, q.quote_reason,
               ROUND(EXTRACT(EPOCH FROM (q.received_at - r.created_at)) * 1000)::bigint AS observed_latency_ms,
               d.id AS dealer_id, d.code AS dealer, d.name AS dealer_name
        FROM quotes q
        JOIN rfqs r ON r.id = q.rfq_id
        JOIN dealers d ON d.id = q.dealer_id
        WHERE q.rfq_id = ?
        ORDER BY q.received_at, d.code, q.id
        """, asOf, rfqId);
  }

  @Transactional
  public Map<String, Object> cancel(UUID rfqId) {
    CurrentUser user = AuthContext.require();
    var rfq = guard.lock(rfqId, user);
    if ("CANCELLED".equals(rfq.get("status"))) return get(rfqId);
    var closed = jdbc.queryForList("""
        UPDATE rfqs SET status = 'CANCELLED' WHERE id = ? AND expires_at > statement_timestamp()
        RETURNING statement_timestamp()
        """, Timestamp.class, rfqId);
    if (closed.isEmpty()) {
      throw new ApiException(HttpStatus.CONFLICT, "RFQ_EXPIRED", "RFQ is expired");
    }
    quoteExpiry.expireThrough(rfqId, closed.getFirst());
    jdbc.update("UPDATE quotes SET status = 'INACTIVE' WHERE rfq_id = ? AND status = 'ACTIVE'", rfqId);
    guard.clearSchedule(rfqId);
    auditService.record("RFQ_CANCELLED", "RFQ", rfqId, user.id(), Map.of("status", "CANCELLED"));
    outboxService.enqueue("rfq.cancelled", rfqId, Map.of("rfq_id", rfqId, "status", "CANCELLED"));
    AfterCommit.run(() -> messagingService.status(rfqId, Map.of("event_type", "RFQ_CANCELLED", "rfq_id", rfqId, "status", "CANCELLED")));
    AfterCommit.run(() -> quoteBoardCacheService.clearBoard(rfqId));
    return get(rfqId);
  }

  @Scheduled(fixedDelay = 1000)
  @Transactional
  public void expireQuotesAndRfqs() {
    // Maintain the same lock order as execution and cancellation. Busy RFQs are retried next tick.
    var due = jdbc.queryForList("""
        SELECT r.id FROM rfqs r
        WHERE r.status IN ('OPEN', 'QUOTING') AND (r.expires_at <= now() OR EXISTS (
          SELECT 1 FROM quotes q WHERE q.rfq_id = r.id AND q.status = 'ACTIVE' AND q.expires_at <= now()
        ))
        ORDER BY r.expires_at LIMIT 250 FOR UPDATE SKIP LOCKED
        """, UUID.class);
    if (due.isEmpty()) return;
    Timestamp cutoff = jdbc.queryForObject("SELECT transaction_timestamp()", Timestamp.class);
    for (UUID rfqId : due) {
      quoteExpiry.expireThrough(rfqId, cutoff);
      if (jdbc.update("UPDATE rfqs SET status = 'EXPIRED' WHERE id = ? AND expires_at <= now()", rfqId) == 1) {
        guard.clearSchedule(rfqId);
        auditService.record("RFQ_EXPIRED", "RFQ", rfqId, null, Map.of("status", "EXPIRED"));
        outboxService.enqueue("rfq.expired", rfqId, Map.of("rfq_id", rfqId, "status", "EXPIRED"));
        AfterCommit.run(() -> messagingService.status(rfqId, Map.of("event_type", "RFQ_EXPIRED", "rfq_id", rfqId, "status", "EXPIRED")));
        AfterCommit.run(() -> quoteBoardCacheService.clearBoard(rfqId));
      }
    }
  }

  private List<UUID> resolveDealerIds(Object dealerIds, Object dealerCodes) {
    Object raw = dealerIds == null || (dealerIds instanceof List<?> list && list.isEmpty()) ? dealerCodes : dealerIds;
    if (raw == null) return List.of();
    if (!(raw instanceof List<?> values)) {
      throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_DEALERS", "Dealers must be an array of IDs or codes");
    }
    if (values.isEmpty()) return List.of();
    var requested = new LinkedHashSet<String>();
    for (Object item : values) {
      if (!(item instanceof String value) || value.isBlank()) {
        throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_DEALERS", "Each dealer must be an ID or code");
      }
      requested.add(value.trim().toUpperCase(Locale.ROOT));
    }
    var directory = new HashMap<String, UUID>();
    var keys = requested.toArray(String[]::new);
    jdbc.query("""
        SELECT id, code FROM dealers
        WHERE code = ANY (?::text[]) OR upper(id::text) = ANY (?::text[])
        """, rs -> {
      var id = rs.getObject("id", UUID.class);
      directory.put(rs.getString("code"), id);
      directory.put(id.toString().toUpperCase(Locale.ROOT), id);
    }, keys, keys);
    var ids = new LinkedHashSet<UUID>();
    for (String key : requested) {
      var dealer = directory.get(key);
      if (dealer == null) {
        throw new ApiException(HttpStatus.BAD_REQUEST, "UNKNOWN_DEALER", "Unknown dealer: " + key);
      }
      ids.add(dealer);
    }
    return List.copyOf(ids);
  }

  private boolean isBlankish(Object value) {
    if (value == null) return true;
    String text = String.valueOf(value);
    return text.isBlank() || text.equals("null");
  }
}
