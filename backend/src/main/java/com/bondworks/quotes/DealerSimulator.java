package com.bondworks.quotes;

import com.bondworks.audit.AuditService;
import com.bondworks.cache.QuoteBoardCacheService;
import com.bondworks.common.AfterCommit;
import com.bondworks.common.Numbers;
import com.bondworks.dealers.SizeImpact;
import com.bondworks.events.OutboxService;
import com.bondworks.websocket.RfqMessagingService;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Timestamp;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class DealerSimulator {
  private static final BigDecimal TEN_THOUSAND = new BigDecimal("10000");
  private final JdbcTemplate jdbc;
  private final TransactionTemplate transactions;
  private final ScheduledExecutorService quoteScheduler;
  private final AuditService auditService;
  private final OutboxService outboxService;
  private final RfqMessagingService messagingService;
  private final QuoteBoardCacheService quoteBoardCacheService;

  public DealerSimulator(
      JdbcTemplate jdbc,
      TransactionTemplate transactions,
      ScheduledExecutorService quoteScheduler,
      AuditService auditService,
      OutboxService outboxService,
      RfqMessagingService messagingService,
      QuoteBoardCacheService quoteBoardCacheService) {
    this.jdbc = jdbc;
    this.transactions = transactions;
    this.quoteScheduler = quoteScheduler;
    this.auditService = auditService;
    this.outboxService = outboxService;
    this.messagingService = messagingService;
    this.quoteBoardCacheService = quoteBoardCacheService;
  }

  private static final String DEALERS = """
        SELECT rd.rfq_id, d.id AS dealer_id, d.code, d.avg_latency_ms, d.base_spread_bps,
               d.response_probability, d.size_capacity, r.time_in_force_seconds, b.code AS bond_code,
               CASE WHEN r.side = 'SELL' AND a.source = 'SIMULATED_INVENTORY'
                    THEN -a.inventory_adjustment_bps
                    ELSE COALESCE(a.inventory_adjustment_bps, 0) END AS inventory_adjustment_bps
        FROM rfq_dealers rd
        JOIN rfqs r ON r.id = rd.rfq_id
        JOIN bonds b ON b.id = r.bond_id
        JOIN dealers d ON d.id = rd.dealer_id
        LEFT JOIN dealer_axes a ON a.dealer_id = d.id AND a.bond_id = b.id
        """;

  public void planResponses(UUID rfqId) {
    var dealers = jdbc.queryForList(DEALERS + " WHERE rd.rfq_id = ? ORDER BY d.code", rfqId);
    for (var dealer : dealers) {
      if (!shouldRespond(dealer)) continue;
      long latency = demoLatency(dealer);
      jdbc.update("""
          UPDATE rfq_dealers SET response_due_at = statement_timestamp() + (? * interval '1 millisecond')
          WHERE rfq_id = ? AND dealer_id = ?
          """, latency, rfqId, dealer.get("dealer_id"));
      AfterCommit.run(() -> quoteScheduler.schedule(() -> createQuote(rfqId, dealer), latency, TimeUnit.MILLISECONDS));
    }
  }

  // Local timers keep short delays responsive. The durable schedule handles
  // process restarts and retries when the initial transaction failed.
  @Scheduled(fixedDelay = 1000)
  public void recoverOverdueResponses() {
    var overdue = jdbc.queryForList(DEALERS + """
        WHERE rd.response_due_at < statement_timestamp() - interval '250 milliseconds'
          AND r.status IN ('OPEN','QUOTING') AND r.expires_at > statement_timestamp()
        ORDER BY rd.response_due_at, rd.rfq_id, rd.dealer_id LIMIT 100
        """);
    for (var dealer : overdue) {
      quoteScheduler.execute(() -> createQuote((UUID) dealer.get("rfq_id"), dealer));
    }
  }

  private void createQuote(UUID rfqId, Map<String, Object> dealer) {
    // Scheduler callbacks run outside the Spring proxy. Commit the quote and its
    // audit event together before it can be executed or shown on the board.
    int ttl = quoteTtlSeconds(dealer, ((Number) dealer.get("time_in_force_seconds")).intValue());
    var payload = transactions.execute(tx -> persistQuote(rfqId, dealer, ttl));
    if (payload == null) return;
    quoteBoardCacheService.cacheQuote(rfqId, (UUID) payload.get("quote_id"), payload, ((Number) dealer.get("time_in_force_seconds")).intValue());
    messagingService.quote(rfqId, payload);
    messagingService.status(rfqId, Map.of("event_type", "RFQ_STATUS", "rfq_id", rfqId, "status", "QUOTING"));
  }

  private Map<String, Object> persistQuote(UUID rfqId, Map<String, Object> dealer, int ttl) {
    List<Map<String, Object>> rfqs = jdbc.queryForList("""
        SELECT r.side, r.quantity, b.mid_price, b.mid_yield
        FROM rfqs r
        JOIN bonds b ON b.id = r.bond_id
        WHERE r.id = ? AND r.status IN ('OPEN', 'QUOTING') AND r.expires_at > clock_timestamp()
        FOR UPDATE OF r
        """, rfqId);
    if (rfqs.isEmpty()) return null;
    // Claim the invitation before the final deadline check. A blocked or rescheduled
    // timer must never make a dealer appear to have quoted without a stored price.
    if (jdbc.update("""
        UPDATE rfq_dealers SET response_due_at = NULL
        WHERE rfq_id = ? AND dealer_id = ? AND response_due_at <= statement_timestamp()
        """, rfqId, dealer.get("dealer_id")) != 1) return null;
    Map<String, Object> rfq = rfqs.getFirst();
    String rfqSide = String.valueOf(rfq.get("side"));
    BigDecimal mid = Numbers.bd(rfq.get("mid_price"));
    BigDecimal midYield = Numbers.bd(rfq.get("mid_yield"));
    var premium = SizeImpact.premiumBps(Numbers.bd(rfq.get("quantity")), Numbers.bd(dealer.get("size_capacity")));
    BigDecimal spreadBps = spread(dealer, premium);
    BigDecimal delta = mid.multiply(spreadBps).divide(TEN_THOUSAND, 8, RoundingMode.HALF_UP);
    BigDecimal price = rfqSide.equals("BUY") ? mid.add(delta) : mid.subtract(delta);
    BigDecimal yield = rfqSide.equals("BUY")
        ? midYield.subtract(delta.multiply(new BigDecimal("0.45")))
        : midYield.add(delta.multiply(new BigDecimal("0.45")));
    int latency = Math.toIntExact(demoLatency(dealer));
    UUID dealerId = (UUID) dealer.get("dealer_id");
    String reason = quoteReason(dealer, rfqSide, spreadBps, premium);
    // Use the database clock after acquiring the RFQ lock, including any time spent waiting.
    var inserted = jdbc.queryForList("""
        INSERT INTO quotes (rfq_id, dealer_id, side, price, yield_value, spread_bps, quantity,
                            status, received_at, expires_at, latency_ms, response_latency_ms, quote_reason)
        SELECT id, ?, ?, ?, ?, ?, quantity, 'ACTIVE', statement_timestamp(),
               LEAST(expires_at, statement_timestamp() + (? * interval '1 second')), ?, ?, ?
        FROM rfqs WHERE id = ? AND expires_at > statement_timestamp()
        RETURNING id, received_at, expires_at
        """, dealerId, rfqSide.equals("BUY") ? "OFFER" : "BID",
        Numbers.scale(price, 6), Numbers.scale(yield, 6), Numbers.scale(spreadBps, 6),
        ttl, latency, latency, reason, rfqId);
    if (inserted.isEmpty()) return null;
    jdbc.update("UPDATE rfq_dealers SET status = 'QUOTED' WHERE rfq_id = ? AND dealer_id = ?", rfqId, dealerId);
    var quote = inserted.getFirst();
    UUID quoteId = (UUID) quote.get("id");

    jdbc.update("UPDATE rfqs SET status = 'QUOTING' WHERE id = ? AND status = 'OPEN'", rfqId);
    auditService.record("QUOTE_RECEIVED", "QUOTE", quoteId, null, Map.of(
        "rfq_id", rfqId,
        "dealer", dealer.get("code"),
        "price", Numbers.scale(price, 6),
        "spread_bps", Numbers.scale(spreadBps, 6),
        "latency_ms", latency));
    outboxService.enqueue("quote.received", quoteId, Map.of("quote_id", quoteId, "rfq_id", rfqId, "dealer", dealer.get("code")));
    Map<String, Object> quotePayload = new LinkedHashMap<>();
    quotePayload.put("event_type", "QUOTE_RECEIVED");
    quotePayload.put("rfq_id", rfqId);
    quotePayload.put("quote_id", quoteId);
    quotePayload.put("dealer_id", dealerId);
    quotePayload.put("dealer", dealer.get("code"));
    quotePayload.put("side", rfqSide.equals("BUY") ? "OFFER" : "BID");
    quotePayload.put("price", Numbers.scale(price, 6));
    quotePayload.put("yield_value", Numbers.scale(yield, 6));
    quotePayload.put("spread_bps", Numbers.scale(spreadBps, 6));
    quotePayload.put("quantity", rfq.get("quantity"));
    quotePayload.put("status", "ACTIVE");
    quotePayload.put("latency_ms", latency);
    quotePayload.put("response_latency_ms", latency);
    quotePayload.put("quote_reason", reason);
    quotePayload.put("received_at", ((Timestamp) quote.get("received_at")).toInstant().toString());
    quotePayload.put("expires_at", ((Timestamp) quote.get("expires_at")).toInstant().toString());
    return quotePayload;
  }

  private boolean shouldRespond(Map<String, Object> dealer) {
    String bondCode = String.valueOf(dealer.get("bond_code"));
    String code = String.valueOf(dealer.get("code"));
    if (bondCode.equals("UST-10Y-2036") && code.equals("DB")) {
      return false;
    }
    if (bondCode.equals("UST-10Y-2036")) {
      return true;
    }
    BigDecimal probability = Numbers.bd(dealer.get("response_probability"));
    int deterministic = Math.abs((bondCode + code).hashCode() % 100);
    return deterministic < probability.multiply(new BigDecimal("100")).intValue();
  }

  private long demoLatency(Map<String, Object> dealer) {
    String bondCode = String.valueOf(dealer.get("bond_code"));
    String code = String.valueOf(dealer.get("code"));
    if (bondCode.equals("UST-10Y-2036")) {
      return switch (code) {
        case "JPM" -> 286L;
        case "CITI" -> 412L;
        case "GS" -> 830L;
        case "MS" -> 1200L;
        case "BOFA" -> 1900L;
        case "BARC" -> 4800L;
        default -> 2600L;
      };
    }
    long base = ((Number) dealer.get("avg_latency_ms")).longValue();
    return Math.max(100L, base + Math.abs(String.valueOf(dealer.get("code")).hashCode() % 350));
  }

  private int quoteTtlSeconds(Map<String, Object> dealer, int tif) {
    if (String.valueOf(dealer.get("bond_code")).equals("UST-10Y-2036") && String.valueOf(dealer.get("code")).equals("BARC")) {
      return 3;
    }
    return tif;
  }

  private BigDecimal spread(Map<String, Object> dealer, BigDecimal premium) {
    BigDecimal base = Numbers.bd(dealer.get("base_spread_bps"));
    BigDecimal sizePenalty = new BigDecimal("0.4").add(premium);
    BigDecimal volatilityPenalty = new BigDecimal("0.6");
    BigDecimal inventoryAdjustment = Numbers.bd(dealer.get("inventory_adjustment_bps"));
    BigDecimal modeled = base.add(sizePenalty).add(volatilityPenalty).add(inventoryAdjustment).max(BigDecimal.ONE);
    if (String.valueOf(dealer.get("bond_code")).equals("UST-10Y-2036")) {
      return switch (String.valueOf(dealer.get("code"))) {
        case "CITI" -> new BigDecimal("5.7");
        case "GS" -> new BigDecimal("6.5");
        case "JPM" -> new BigDecimal("7.8");
        case "MS" -> new BigDecimal("9.3");
        case "BOFA" -> new BigDecimal("10.2");
        case "BARC" -> new BigDecimal("12.0");
        default -> modeled;
      };
    }
    return modeled;
  }

  private String quoteReason(Map<String, Object> dealer, String rfqSide, BigDecimal spread, BigDecimal premium) {
    String side = rfqSide.equals("BUY") ? "offer" : "bid";
    String quote = dealer.get("code") + " " + side + " on " + dealer.get("bond_code");
    if ("UST-10Y-2036".equals(dealer.get("bond_code"))) {
      return quote + " uses a scripted demo spread of " + spread + " bps.";
    }
    BigDecimal adjustment = Numbers.bd(dealer.get("inventory_adjustment_bps")).stripTrailingZeros();
    return quote + " includes a simulated inventory adjustment of " + adjustment.toPlainString()
        + " bps and a size premium of " + premium.stripTrailingZeros().toPlainString() + " bps.";
  }
}
