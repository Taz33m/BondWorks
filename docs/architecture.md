# Architecture

```mermaid
flowchart LR
  UI["React workstation"] --> REST["Spring Boot REST API"]
  REST --> RFQ["RFQ service"]
  RFQ -->|Schedules quotes| DEALER["In-process dealer simulator"]
  REST --> EXEC["Execution service"]
  EXEC --> ANALYTICS["Execution analytics"]
  RFQ --> PG["PostgreSQL"]
  DEALER --> PG
  EXEC --> PG
  ANALYTICS --> PG
  RFQ --> REDIS["Redis cache"]
  DEALER --> REDIS
  EXEC --> REDIS
  RFQ --> WS["WebSocket/STOMP"]
  DEALER --> WS
  EXEC --> WS
  WS --> UI
  PG -->|Outbox rows| OUTBOX["Scheduled publisher"]
  OUTBOX -->|When enabled| RP["Redpanda / Kafka topics"]
```

## RFQs and execution

`RfqService.create` stores the RFQ and dealer invitations, then calls `DealerSimulator.scheduleQuotes` after the transaction commits. A scheduled executor handles each simulated response. The simulator locks the RFQ, checks that it is open for quotes, and writes the quote, audit event, and outbox row together. After commit, the simulator updates Redis and sends a STOMP notification. The workstation refreshes the RFQ and quotes on notifications and reconnects. It also polls both endpoints to recover missed messages.

`ExecutionService` locks the RFQ and chosen quote, checks eligibility, and records the trade, any required rationale, and analytics. PostgreSQL enforces one trade per RFQ and stores idempotency responses. Redis caches RFQ status, quotes, and responses. PostgreSQL remains authoritative for execution and retries.

Cancellation, quote creation, execution, and expiry all lock the RFQ first. The expiry worker skips busy requests and retries on its next pass. The read endpoints check deadlines before the worker persists the final expiry events. Replay keeps refreshing while `expiry_pending` is true.

## Event publication and replay

`OutboxService` polls PostgreSQL every second and publishes pending events when `BONDWORKS_KAFKA_ENABLED=true`. Docker Compose enables publication. The standalone backend defaults to disabled. The simulator and [event replay](event-replay.md) both run independently of Kafka.

Each poll leases up to 50 rows for five minutes. A broker acknowledgement marks an event published. A failed send schedules a retry, and an abandoned lease becomes eligible again. Delivery is at least once, so consumers should tolerate duplicates. The in-process dealer scheduler does not recover unissued quotes across a process restart.

Replay reads the audit log from PostgreSQL. The trade analytics timeline uses the same RFQ-scoped endpoint.
