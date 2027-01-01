# Architecture

```mermaid
flowchart LR
  UI["React workstation"] --> NGINX["Nginx in Compose"] --> REST["Spring Boot REST API"]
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
  WS --> NGINX
  NGINX --> UI
  PG -->|Outbox rows| OUTBOX["Scheduled publisher"]
  OUTBOX -->|When enabled| RP["Redpanda / Kafka topics"]
```

## RFQs and execution

`RfqService.create` stores the RFQ and dealer invitations. In the same transaction, `DealerSimulator.planResponses` persists a due time for each responding dealer. After commit, a local timer handles each planned response. A recovery worker checks overdue invitations every second, including after a process restart. Both paths lock the RFQ and claim the same pending invitation. The first successful transaction clears its due time. Closing the RFQ clears any pending responses. The simulated delay is `latency_ms`. The board and new evidence exports also expose `observed_latency_ms`, measured from request creation to database receipt and rounded to the nearest millisecond. A restart or lock wait can increase the observed time. The execution report shows both values when available. The dealer summaries compare the simulated delays.

The simulator locks the RFQ, checks that it is open for quotes, and writes the quote, audit event, and outbox row together. After commit, the simulator updates Redis and sends a STOMP notification. The workstation refreshes the RFQ and quotes on notifications and reconnects. It also polls both endpoints to recover missed messages.

`ExecutionService` locks the RFQ and chosen quote, checks eligibility, and records the trade, any required rationale, and analytics. PostgreSQL enforces one trade per RFQ and stores idempotency responses. Redis caches RFQ status, quotes, and responses. PostgreSQL remains authoritative for execution and retries.

The 24-hour response window starts when execution finishes. Each minute the retention worker removes up to 500 expired, completed response keys. It skips locked rows and leaves trades, audit events and execution evidence intact. Once a key has expired, retrying an already filled RFQ still returns a conflict because the RFQ is closed.

Cancellation, quote creation, execution, and expiry all lock the RFQ first. The expiry worker skips busy requests and retries on its next pass. The read endpoints check deadlines before the worker persists the final expiry events. Replay keeps refreshing while `expiry_pending` is true.

## Event publication and replay

`OutboxService` polls PostgreSQL every second and publishes pending events when `BONDWORKS_KAFKA_ENABLED=true`. Docker Compose enables publication. The standalone backend defaults to disabled. The simulator and [event replay](event-replay.md) both run independently of Kafka.

Each poll leases up to 50 rows for five minutes. A broker acknowledgement marks an event published. A failed send schedules a retry, and an abandoned lease becomes eligible again. Delivery is at least once, so consumers should tolerate duplicates.

Replay reads the audit log from PostgreSQL. The execution report links to the same RFQ-scoped endpoint.

## Decision time and evidence

The execution service checks the RFQ deadline after acquiring its lock. It then locks the chosen quote and ranks every active quote that remains valid at the database statement timestamp. That timestamp becomes the trade time. The UI also sends the ID of the leading price the trader reviewed. A change to that leader requires another review.

Each new trade stores its exact ranked quotes, reference mid, reason, and computed analytics in `execution_evidence` in the trade transaction. The JSON download reads the stored document. Older trades without a capture retain their original analytics. There is no backfill from today's prices.

## Local runtime

Compose serves built static files and proxies `/api/` and `/ws` through Nginx. The development server still supports independent API and WebSocket URLs. `GET /health` reports process liveness. `GET /ready` checks database access and returns HTTP 503 if PostgreSQL is unavailable. Redis and Kafka can be unavailable during trade execution.

The deployment is a single local workstation. The STOMP broker is in memory, the users are seeded demo identities, and the outbox has no retention job. A multi-instance service would need shared notifications, managed identities, monitoring and a retention policy.
