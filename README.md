<p align="center">
  <img src="docs/logo-readme.png" alt="BondWorks logo" width="560" />
</p>

<h1 align="center">BondWorks</h1>

<p align="center">
  A fixed-income RFQ simulator. Compare live dealer quotes, execute a simulated trade<br />
  and see exactly what your choice cost.
</p>

<p align="center">
  <a href="https://github.com/Taz33m/BondWorks/actions/workflows/ci.yml">
    <img alt="CI" src="https://github.com/Taz33m/BondWorks/actions/workflows/ci.yml/badge.svg?branch=main" />
  </a>
  <img alt="Java 21" src="https://img.shields.io/badge/Java-21-0f172a?logo=openjdk" />
  <img alt="React" src="https://img.shields.io/badge/React-TypeScript-2563eb?logo=react" />
  <img alt="Docker" src="https://img.shields.io/badge/Docker-Compose-0891b2?logo=docker" />
  <a href="LICENSE">
    <img alt="License" src="https://img.shields.io/github/license/Taz33m/BondWorks" />
  </a>
</p>

<p align="center">
  <a href="https://youtu.be/SVm1ZUcQQw4">
    <img alt="Watch the earlier demo on YouTube" src="https://img.shields.io/badge/Watch%20Demo-YouTube-c4302b?style=for-the-badge&logo=youtube" />
  </a>
  <a href="docs/architecture.md">
    <img alt="Architecture" src="https://img.shields.io/badge/Architecture-System%20Design-111827?style=for-the-badge" />
  </a>
  <a href="docs/api.md">
    <img alt="API docs" src="https://img.shields.io/badge/API-Reference-374151?style=for-the-badge" />
  </a>
</p>

<p align="center">
  <a href="#running-locally"><strong>Run locally</strong></a> ·
  <a href="docs/demo-script.md">Two-minute walkthrough</a> ·
  <a href="#visual-tour">Visual tour</a> ·
  <a href="#python-sdk">Python SDK</a> ·
  <a href="#tests">Tests</a>
</p>

<p align="center">
  <a href="docs/screenshots/02-live-rfq-blotter.png">
    <img src="docs/screenshots/02-live-rfq-blotter.png" alt="BondWorks live RFQ blotter" width="100%" />
  </a>
</p>

## Visual tour

Press **⌘K** or **Ctrl+K** to find a page or open a bond ticket. Use the arrow keys on the Treasury curve to inspect each tenor. On the quote board, **Est. cost vs best** shows the dollar difference before you trade.

The [browser test](frontend/e2e/workstation.spec.ts) captured these screens from the running app. Click any image for the full view. The [capture notes](docs/screenshots/README.md) identify the build and the [original design mockups](docs/reference/stitch_institutional_rfq_trading_workstation).

| 01 · Find a bond | 02 · Invite dealers |
| --- | --- |
| [![Dated reference rates and Treasury curve spreads beside the bond list](docs/screenshots/00-overview.png)](docs/screenshots/00-overview.png) | [![Scripted responses and a six-print market tape for the $5 million request](docs/screenshots/01-new-rfq-ticket.png)](docs/screenshots/01-new-rfq-ticket.png) |
| **03 · Compare live offers** | **04 · Review the fill** |
| [![Citi leads a live Treasury auction](docs/screenshots/02-live-rfq-blotter.png)](docs/screenshots/02-live-rfq-blotter.png) | [![JPM fills at rank three with $1,061.85 missed savings](docs/screenshots/03-trade-analytics.png)](docs/screenshots/03-trade-analytics.png) |
| **05 · Trace the decision** | **06 · Compare dealers** |
| [![Audit events for the same RFQ](docs/screenshots/04-audit-log.png)](docs/screenshots/04-audit-log.png) | [![Dealer response rates, win rates and latency](docs/screenshots/05-dealer-performance.png)](docs/screenshots/05-dealer-performance.png) |

## What did the faster quote cost?

On the [quote board above](docs/screenshots/02-live-rfq-blotter.png), JPM responded first. Citi offered a better price shortly afterward. On a $5 million Treasury buy, selecting JPM cost **$1,061.85** more. Bond prices are quoted per $100 of face value.

```text
(101.203878 − 101.182641) × 5,000,000 / 100 = 1,061.85
```

The [execution report](docs/screenshots/03-trade-analytics.png) also compares the fill with **six simulated prints** worth $15 million in face value. Their volume-weighted average price was 101.173233. JPM's price was 3.0 bps above that benchmark.

The report stores the eligible quotes, their ranking, the trader's rationale, the reference mid, the individual prints and the analytics in one transaction. Download the JSON evidence or open the [event replay](docs/event-replay.md) to review the decision.

## Running locally

Install Docker with Compose v2, then run the following commands. No API keys are required.

```bash
git clone https://github.com/Taz33m/BondWorks.git
cd BondWorks
docker compose up --build -d --wait
```

Open [BondWorks](http://localhost:5173) and choose **Continue as Trader**. Two historical trades are included. New trades capture the full quote snapshot. The historical examples retain their original analytics only.

1. Open **New RFQ**. Keep the $5 million buy, the 2036 Treasury and all seven dealers.
2. Submit the RFQ and compare the offers. Select JPM after Citi and GS have quoted to reproduce the example above.
3. Review the price difference, choose a rationale and execute. Download the evidence and compare it with the audit log.
4. Search for `TX-2033` on Overview. Compare a buy and a sell of the same size to see inventory change the winning dealer.

The UI runs on port 5173, the API on 8080 and [Redpanda Console](http://localhost:8081) on 8081. Compose binds host ports to loopback. Copy [`.env.example`](.env.example) to `.env` to override defaults. Use `docker compose down` to stop the stack and keep its database.

## How quotes work

The seed contains 25 bonds across five sectors and seven simulated dealers. Each bond has [simulated market prints](docs/data-strategy.md) for price comparisons. The prints are a one-time fixture and age with the local database.

- **Scripted Treasury.** For `UST-10Y-2036`, the [demo schedule](backend/src/main/java/com/bondworks/dealers/ScriptedTreasury.java) fixes each spread and delay. The ticket shows each planned response before submission. JPM is scheduled first at 286 ms. Citi has the tightest spread at 5.7 bps. Barclays arrives at 4.8 seconds with a three-second lifetime. Deutsche Bank stays silent.
- **Inventory pricing.** The other 24 bonds combine a dealer's base spread, size and volatility adjustments, and a reproducible inventory position. A dealer looking to sell prices more competitively for a client buy. Reversing the side reverses the inventory adjustment.
- **Execution.** Lower offers win buys and higher bids win sells. Earlier receipt breaks price ties. A changed leader requires the workstation user to review prices again. A non-best choice requires a rationale.
- **Measurement.** Dealer win rate is fills divided by quotes received. The response rate uses invitations as the denominator. [Execution quality](docs/execution-quality-dashboard.md) includes slippage, price dispersion, cover distance and missed savings.

## Technical architecture

```mermaid
flowchart LR
  Desk["React workstation"] <-->|REST and STOMP via Nginx| API["Spring Boot"]
  SDK["Python SDK"] -->|HTTP| API
  API --> RFQ["RFQ service"]
  RFQ -->|Schedule| Sim["Dealer simulator"]
  API --> Trade["Execution and analytics"]
  RFQ --> DB[("PostgreSQL")]
  Sim -->|Quote and audit| DB
  Trade -->|Trade and evidence| DB
  Sim --> Cache[("Redis cache")]
  Sim -->|Notify after commit| API
  DB -->|Outbox rows| Publisher["Scheduled publisher"]
  Publisher -->|Optional| Topics["Redpanda / Kafka"]
```

Spring Boot schedules dealer responses and recovers overdue invitations from PostgreSQL. The workstation refreshes quotes after WebSocket notifications. The audit log drives replay even when the broker is offline.

### Engineering decisions

| Problem | Implementation |
| --- | --- |
| Two trades reach one RFQ concurrently | PostgreSQL locks the RFQ first, then the chosen quote. A unique constraint enforces one fill. The [concurrency test](backend/src/test/java/com/bondworks/ConcurrentExecutionTest.java) waits until both competing requests reach the lock. |
| An execution response is lost | The API stores the successful response for 24 hours. The same user, key and request return the same trade. Changed inputs return a conflict. |
| The backend restarts mid-auction | PostgreSQL stores due times for pending responses. The local timer and recovery worker claim the same invitation under the RFQ lock. |
| A browser reconnects or misses a quote | STOMP notifications trigger a refresh of the persisted board. Polling provides a fallback. |
| Kafka is unavailable | A transactional outbox retries publication until acknowledgement. Redpanda receives events independently of pricing and replay. Consumers must tolerate duplicates. |
| Quotes expire after execution | An [execution snapshot](backend/src/main/java/com/bondworks/execution/ExecutionEvidence.java) preserves eligible prices and costs. A separate ordered audit log records lifecycle events. |

Java 21 and Spring Boot handle execution, PostgreSQL and Flyway manage state, and Redis caches quote boards. React and TypeScript power the workstation. [Rune](frontend/rune/README.md) draws the Treasury curve and session graphics through WebAssembly. Nginx serves the built frontend and proxies the API and WebSocket. See the [system diagram](docs/architecture.md) and [data model](docs/data-model.md).

## API surface

| Workflow | Endpoint |
| --- | --- |
| Start a demo session | `POST /api/auth/demo-login` |
| Choose an instrument and counterparties | `GET /api/bonds` · `GET /api/rfqs/recommendations` |
| Request and compare prices | `POST /api/rfqs` · `GET /api/rfqs/{id}/quotes` |
| Close the auction | `POST /api/rfqs/{id}/execute` · `POST /api/rfqs/{id}/cancel` |
| Inspect the decision | `GET /api/trades/{id}/analytics` · `GET /api/trades/{id}/evidence` |
| Replay events | `GET /api/event-replay/rfqs/{rfqId}` |

See the [API reference](docs/api.md) for payloads, demo identities and retry behavior.

## Python SDK

With the stack running, install the SDK in a Python 3.10+ virtual environment.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -e ./python-sdk pytest
```

```python
from bondworks import Client

with Client() as desk:
    rfq = desk.create_rfq(bond_code="TX-2033", side="SELL", dealers=["CITI", "GS"])
    quotes = desk.wait_for_quotes(rfq.id, min_quotes=2, timeout=5)
    best = quotes.best_by_price(rfq.side)
    trade = desk.execute_quote(rfq.id, best.id, expected_best_quote_id=best.id)
    evidence = desk.get_execution_evidence(trade.trade_id)
    print(evidence["dealer"], evidence["analytics"]["missed_savings_usd"])
```

Use `cancel_rfq` to withdraw an open request. Pass a client-generated `idempotency_key` to `execute_quote` and reuse it with identical inputs when retrying. See [API details](docs/api.md).

## Verify an execution report offline

After downloading a report from the workstation, use Python 3.10+ with no extra packages. Replace the example path with your file.

```bash
python3 scripts/verify_evidence.py path/to/bondworks-trade.json
```

The verifier recomputes quote priority, eligibility, missed savings, cover, price dispersion and slippage using decimal arithmetic. For version 2 reports it also checks each simulated print and recomputes the volume-weighted average price (VWAP) and the execution cost against it. It checks every supplied file and exits with a failure code if any check fails. It can confirm internal consistency only. It cannot establish who created the file or whether a quote was omitted.

## Reproduce the 50-trade check

Run `.venv/bin/python scripts/verify_market.py` against a local Compose stack after installing the SDK. **This adds 50 simulated trades to the local history.** It submits a $5 million buy and sell for each bond, invites every dealer, then waits six seconds after submission before selecting prices. The script retries each fill and independently checks each export's ranking, dollar costs and replay sequence.

To keep the original JSON downloads, add `--evidence-dir verified-reports`. Each new successful [CI run](https://github.com/Taz33m/BondWorks/actions/workflows/ci.yml) publishes its 50 simulated reports in the **execution-evidence** artifact for 14 days. Extract the archive and pass the JSON files to the offline verifier.

One run on the supplied seed produced the following results. This is a simulation check. The counts depend on which responses arrive before execution.

| Winning dealer | Buys | Sells |
| --- | ---: | ---: |
| Citi | 13 | 12 |
| Goldman Sachs | 8 | 7 |
| JPMorgan | 2 | 3 |
| Morgan Stanley | 1 | 2 |
| Bank of America | 1 | 1 |
| Barclays | 0 | 0 |
| Deutsche Bank | 0 | 0 |

## Tests

Run from the repository root. The backend uses JDK 21, Maven and PostgreSQL 16 through Testcontainers. The frontend uses Node 22. The Python commands use the environment above.

```bash
(cd backend && mvn verify)
(cd frontend && npm ci && npm test && npm run build)
.venv/bin/python -m pytest tests
.venv/bin/python scripts/validate_data.py
```

For an existing disposable PostgreSQL database, set `BONDWORKS_TEST_DATABASE_URL` to its JDBC URL and supply `POSTGRES_USER` and `POSTGRES_PASSWORD`. The suite creates an isolated schema.

With Compose running and frontend dependencies installed, run the browser tests. They create a simulated trade and a cancelled RFQ, verify WebSocket reconnection and downloads, and write [screenshots](docs/screenshots/README.md) to `frontend/captures`.

```bash
(cd frontend && npx playwright install chromium && npm run test:e2e)
```

## Documentation

[System design](docs/architecture.md) · [Data model](docs/data-model.md) · [Market data](docs/data-strategy.md) · [Event replay](docs/event-replay.md) · [Execution quality](docs/execution-quality-dashboard.md) · [Demo script](docs/demo-script.md) · [Earlier YouTube demo](https://youtu.be/SVm1ZUcQQw4)

## Scope

BondWorks is a local simulator. It uses shared demo identities, seeded market context and simulated TRACE-like prints. Prices, yields, response delays and inventory are illustrative. It has no live routing, clearing or settlement connection. [Data sources and limits](docs/data-strategy.md) · [Local fixtures](data/README.md) · [License](LICENSE)
