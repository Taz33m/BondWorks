package com.bondworks.quotes;

import com.bondworks.audit.AuditService;
import com.bondworks.cache.QuoteBoardCacheService;
import com.bondworks.common.AfterCommit;
import com.bondworks.events.OutboxService;
import com.bondworks.websocket.RfqMessagingService;
import java.sql.Timestamp;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Component
public class QuoteExpiry {
  private final JdbcTemplate jdbc;
  private final AuditService auditService;
  private final OutboxService outboxService;
  private final RfqMessagingService messagingService;
  private final QuoteBoardCacheService quoteBoardCacheService;

  public QuoteExpiry(JdbcTemplate jdbc, AuditService auditService, OutboxService outboxService,
                     RfqMessagingService messagingService, QuoteBoardCacheService quoteBoardCacheService) {
    this.jdbc = jdbc;
    this.auditService = auditService;
    this.outboxService = outboxService;
    this.messagingService = messagingService;
    this.quoteBoardCacheService = quoteBoardCacheService;
  }

  /** Caller holds the RFQ lock. The cutoff is the time of the decision, even if persistence takes longer. */
  @Transactional(propagation = Propagation.MANDATORY)
  public void expireThrough(UUID rfqId, Timestamp cutoff) {
    var expired = jdbc.queryForList("""
        UPDATE quotes q SET status = 'EXPIRED' FROM rfqs r
        WHERE r.id = ? AND q.rfq_id = r.id AND q.status = 'ACTIVE'
          AND LEAST(q.expires_at, r.expires_at) <= ?
        RETURNING q.id, q.price
        """, rfqId, cutoff);
    for (var quote : expired) {
      UUID quoteId = (UUID) quote.get("id");
      auditService.record("QUOTE_EXPIRED", "QUOTE", quoteId, null, Map.of("rfq_id", rfqId, "price", quote.get("price")));
      outboxService.enqueue("quote.expired", quoteId, Map.of("quote_id", quoteId, "rfq_id", rfqId));
      AfterCommit.run(() -> messagingService.quote(rfqId, Map.of("event_type", "QUOTE_EXPIRED", "quote_id", quoteId, "rfq_id", rfqId)));
      AfterCommit.run(() -> quoteBoardCacheService.removeQuote(rfqId, quoteId));
    }
  }
}
