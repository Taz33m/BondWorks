<p align="center">
  <img src="docs/logo-readme.png" alt="BondWorks Lite logo" width="560" />
</p>

<h1 align="center">BondWorks Lite</h1>

<p align="center">
  A local bond trading simulator for comparing dealer quotes, executing an RFQ, and reviewing the trade and its audit trail.
</p>

<p align="center">
  <img alt="Java 21" src="https://img.shields.io/badge/Java-21-0f172a?logo=openjdk" />
  <img alt="React" src="https://img.shields.io/badge/React-TypeScript-2563eb?logo=react" />
  <img alt="Docker" src="https://img.shields.io/badge/Docker-Compose-0891b2?logo=docker" />
  <a href="LICENSE">
    <img alt="License" src="https://img.shields.io/github/license/Taz33m/BondWorks" />
  </a>
</p>

<p align="center">
  <a href="https://youtu.be/SVm1ZUcQQw4">
    <img alt="Watch demo" src="https://img.shields.io/badge/Watch%20Demo-YouTube-c4302b?style=for-the-badge&logo=youtube" />
  </a>
  <a href="docs/architecture.md">
    <img alt="Architecture" src="https://img.shields.io/badge/Architecture-System%20Design-111827?style=for-the-badge" />
  </a>
  <a href="docs/api.md">
    <img alt="API docs" src="https://img.shields.io/badge/API-Reference-374151?style=for-the-badge" />
  </a>
</p>

<p align="center">
  <strong>Design mockup · Live RFQ blotter</strong><br />
  <a href="docs/screenshots/README.md">
    <img src="docs/screenshots/02-live-rfq-blotter.png" alt="Design mockup of the BondWorks Lite live RFQ blotter" width="100%" />
  </a>
</p>

## Overview

BondWorks Lite is a local-first institutional bond trading simulator. It recreates the decision environment of a buy-side fixed-income RFQ desk: select dealers, request liquidity, compare real-time quotes, execute a trade, and produce post-trade evidence for best execution and compliance review.

The workstation follows a single RFQ from dealer selection through post-trade review.

`Dealer Selection -> Quote Competition -> Execution Decision -> Best-Execution Proof -> Audit Trail`

## Design mockups

These five [design mockups](docs/screenshots/README.md) illustrate the intended workflow. The running app can differ in layout and values. To try it with simulated quotes, follow the [local setup](#running-locally).

1. [New RFQ ticket](docs/screenshots/01-new-rfq-ticket.png) shows how to choose a bond and invite dealers.
2. [Live RFQ blotter](docs/screenshots/02-live-rfq-blotter.png) compares quotes as dealers respond.
3. [Trade analytics](docs/screenshots/03-trade-analytics.png) shows the selected price against alternatives and benchmarks.
4. [Audit log](docs/screenshots/04-audit-log.png) traces the events behind a trade.
5. [Dealer performance](docs/screenshots/05-dealer-performance.png) compares win rates, spreads, and latency.

## How quotes work

**The demo bond `UST-10Y-2036` is scripted.** [DealerSimulator](backend/src/main/java/com/bondworks/quotes/DealerSimulator.java) hardcodes each responding dealer’s spread and response delay. It calculates the price from the bond’s mid price and that spread. With all seven dealers invited, JPM is scheduled first (286 ms), Citi has the tightest spread (5.7 bps), Barclays quotes after 4.8 seconds with a three-second lifetime, and Deutsche Bank does not respond.

For the other 24 seeded bonds, the simulator combines each dealer’s base spread with size and volatility adjustments and a reproducible inventory position for that dealer and bond. A dealer looking to sell offers a tighter price to a buyer and a wider price to a seller. These are simulated quotes. Repeating the same inputs produces the same pricing.

## Core Capabilities

- Dealer selection intelligence using deterministic counterparty scores.
- Simulated dealer axes and inventory fit to explain quote quality.
- Live RFQ blotter with progressive dealer quote updates.
- WebSocket/STOMP notifications and periodic refreshes to recover missed updates.
- Execution and cancellation with row locking, retry keys for executions, and at most one trade per RFQ.
- Best-execution rationale capture when a trader selects a non-best quote.
- Transaction-cost analytics: cover price, quote rank, slippage, spread paid, missed savings, last print, and simulated tape VWAP.
- PostgreSQL audit log for RFQ, quote, execution, rationale, trade, and analytics lifecycle events.
- Python SDK for RFQ submission, cancellation, quote selection, and execution reports.

## Technical Architecture

```mermaid
flowchart LR
  Trader["Trader Workstation<br/>React + TypeScript"] --> REST["REST API<br/>Spring Boot"]
  WS["WebSocket/STOMP updates"] --> Trader

  REST --> Auth["Demo Auth<br/>Seeded Roles + JWT"]
  REST --> RFQ["RFQ Service<br/>Validation + Dealer Selection"]
  REST --> Exec["Execution Engine<br/>Row Lock + Idempotency"]
  Exec --> Analytics["Analytics Engine<br/>TCA + Tape Benchmarks"]

  RFQ --> PG[("PostgreSQL<br/>RFQs, Quotes, Trades, Audit")]
  Exec --> PG
  Analytics --> PG

  RFQ --> Redis[("Redis<br/>RFQ status, quotes, responses")]
  Exec --> Redis

  RFQ -->|Schedules quotes directly| DealerBots["Dealer simulator"]
  DealerBots --> PG
  DealerBots --> Redis
  DealerBots --> WS
  RFQ --> WS
  Exec --> WS

  PG -->|Outbox rows| Publisher["Scheduled publisher"]
  Publisher -->|When enabled| Kafka["Redpanda / Kafka topics"]

  SDK["Python SDK<br/>httpx + Pydantic"] --> REST
```

The simulator runs inside Spring Boot. Kafka publication is optional and independent of quote generation. See the [architecture notes](docs/architecture.md) for details.

## Stack

- Backend: Java 21, Spring Boot, PostgreSQL, Redis, Redpanda-compatible Kafka, Flyway.
- Frontend: React, TypeScript, Vite, WebSocket/STOMP client, workstation-style CSS.
- SDK: Python, httpx, Pydantic.
- DevOps: Docker Compose, seeded demo data, local-first development.
- Demo: narrated YouTube walkthrough of the RFQ workflow.

## Data Strategy

BondWorks uses a three-layer data model:

- Public market context: Treasury curve and reference rates.
- Real-ish benchmarks: simulated TRACE-like market prints for last-print and tape VWAP analytics.
- Simulated proprietary microstructure: dealer quotes, axes, inventory fit, latency, response rates, and best-execution rationale history.

The backend owns all official trade state and numeric calculations. Simulated and generated data is used only to recreate the decision environment of an RFQ desk.

See [docs/data-strategy.md](docs/data-strategy.md) and [data/README.md](data/README.md).

## Running Locally

The full stack runs with Docker Engine and Docker Compose. Compose builds the Java and Node applications inside containers.

```bash
git clone https://github.com/Taz33m/BondWorks.git
cd BondWorks
cp .env.example .env
docker compose up --build
```

Compose binds the following services to the local machine. To change the app ports, set `FRONTEND_PORT` and `BACKEND_PORT` in `.env` before starting Compose.

- Frontend: http://localhost:5173
- Backend: http://localhost:8080
- Redpanda Console: http://localhost:8081

## Tests

For local tests, install JDK 21, Maven, Node 20 or newer, and Python 3.10 or newer. Run these commands from the repository root.

```bash
(cd backend && mvn test)
(cd frontend && npm ci && npm run test && npm run build)
python3 -m venv .venv
.venv/bin/python -m pip install -e ./python-sdk pytest
.venv/bin/python -m pytest tests
.venv/bin/python scripts/validate_data.py
```

The backend suite runs Flyway against PostgreSQL 16 via Testcontainers. Start Docker before running Maven. To use an existing disposable PostgreSQL database instead, set `BONDWORKS_TEST_DATABASE_URL` to its JDBC URL and supply `POSTGRES_USER` and `POSTGRES_PASSWORD`. Each run creates a separate test schema. Redis and Kafka are unnecessary for these tests.

## Demo Mode Auth

BondWorks uses seeded demo identities for local simulation. The SDK uses the demo trader key. Set `BONDWORKS_DEMO_API_KEY` for the backend and pass that same value to `Client(api_key=...)` to override the default.

- Continue as Trader
- Continue as Dealer
- Continue as Admin

There is no signup, password reset, OAuth, SSO, email verification, or user management in the MVP.

## Demo Workflow

1. Open the New RFQ ticket.
2. Select `UST 4.25 2036`, `BUY`, `$5,000,000`, seven dealers, and `30s` time in force.
3. Submit the RFQ and watch the [scripted dealer responses](#how-quotes-work) arrive in the Live RFQ Blotter.
4. Execute the best quote, or select a non-best quote to trigger best-execution rationale capture.
5. Review trade analytics: selected rank, cover price, cover distance, slippage, missed savings, and tape VWAP.
6. Open Event Replay to inspect the lifecycle in order, then compare it with the audit log.
7. Try `TX-2033` with all dealers. Compare the best quote on a buy with the best quote on a sell.

## API Surface

Key endpoints:

- `POST /api/auth/demo-login`
- `GET /api/auth/me`
- `GET /api/bonds`
- `GET /api/dealers`
- `GET /api/rfqs/recommendations`
- `POST /api/rfqs`
- `GET /api/rfqs/{id}`
- `GET /api/rfqs/{id}/quotes`
- `POST /api/rfqs/{id}/cancel`
- `POST /api/rfqs/{id}/execute`
- `GET /api/trades/{id}/analytics`
- `GET /api/audit-events`
- `GET /api/event-replay/rfqs/{id}`
- `GET /api/dealers/performance`
- `GET /api/execution-quality`

WebSocket topics:

- `/topic/rfqs/{rfqId}/quotes`
- `/topic/rfqs/{rfqId}/status`

See [docs/api.md](docs/api.md).

## Python SDK

```python
from bondworks import Client

with Client() as client:
    rfq = client.create_rfq(
        bond_code="UST-10Y-2036",
        side="BUY",
        quantity=5_000_000,
        dealers=["CITI", "JPM", "GS", "MS", "BOFA", "BARC", "DB"],
    )
    quotes = client.wait_for_quotes(rfq.id, timeout=5, min_quotes=5)
    best_quote = quotes.best_by_price(rfq.side)
    trade = client.execute_quote(rfq.id, best_quote.id)
    report = client.get_execution_report(trade.trade_id)
    print(report.slippage_bps)
```

Use `client.cancel_rfq(rfq.id)` to withdraw an open request. For an execution that may need a retry, pass your own `idempotency_key` to `execute_quote` and reuse it with the same quote and rationale. The backend stores the successful response for 24 hours.

## Documentation

- [Architecture](docs/architecture.md)
- [API Reference](docs/api.md)
- [Data Model](docs/data-model.md)
- [Data Strategy](docs/data-strategy.md)
- [Event Replay](docs/event-replay.md)
- [Historical Execution Quality Dashboard](docs/execution-quality-dashboard.md)
- [Demo Script](docs/demo-script.md)

## Project Status

BondWorks Lite is an MVP portfolio project focused on the highest-signal RFQ lifecycle:

`RFQ creation -> live dealer quotes -> execution -> analytics -> audit`

The workstation also includes a historical execution-quality dashboard and RFQ event replay. Future work includes portfolio RFQs, FIX-like protocol modeling, and broader market-data replay.
