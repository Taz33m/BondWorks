# BondWorks

[![CI](https://github.com/Taz33m/BondWorks/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Taz33m/BondWorks/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/Taz33m/BondWorks)](LICENSE)

**A fixed-income request-for-quote simulator that records the prices available when you trade.** Invite dealers, compare live bids or offers, and inspect the dollar cost of your choice after the quotes expire.

[Run locally](#running-locally) · [Two-minute walkthrough](docs/demo-script.md) · [Screenshots](docs/screenshots/README.md) · [Architecture](docs/architecture.md) · [API](docs/api.md) · [Earlier video demo](https://youtu.be/SVm1ZUcQQw4)

[![Execution report showing JPM in third place and $1,061.85 of missed savings](docs/screenshots/03-trade-analytics.png)](docs/screenshots/README.md)

In this [recorded browser run](https://github.com/Taz33m/BondWorks/actions/runs/53183020756), JPM responded first. Citi offered a better price shortly afterward. On a $5 million Treasury buy, selecting JPM cost **$1,061.85** more. Bond prices are quoted per $100 of face value.

```text
(101.203878 − 101.182641) × 5,000,000 / 100 = 1,061.85
```

The report stores the eligible quotes, their ranking, the trader's rationale, the reference mid and the analytics in one transaction. Download the JSON evidence or open the [event replay](docs/event-replay.md) to review the decision.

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

| [Desk overview](docs/screenshots/00-overview.png) | [Live quote board](docs/screenshots/02-live-rfq-blotter.png) |
| --- | --- |
| ![Bond search and Treasury curve](docs/screenshots/00-overview.png) | ![Active offers with time to expiry](docs/screenshots/02-live-rfq-blotter.png) |

The UI runs on port 5173, the API on 8080 and [Redpanda Console](http://localhost:8081) on 8081. Compose binds host ports to loopback. Copy [`.env.example`](.env.example) to `.env` to override defaults. Use `docker compose down` to stop the stack and keep its database.

## How quotes work

The seed contains 25 bonds across five sectors and seven simulated dealers.

- **Scripted Treasury.** For `UST-10Y-2036`, [DealerSimulator](backend/src/main/java/com/bondworks/quotes/DealerSimulator.java) fixes each spread and delay. JPM is scheduled first at 286 ms. Citi has the tightest spread at 5.7 bps. Barclays arrives at 4.8 seconds with a three-second lifetime. Deutsche Bank stays silent.
- **Inventory pricing.** The other 24 bonds combine a dealer's base spread, size and volatility adjustments, and a reproducible inventory position. A dealer looking to sell prices more competitively for a client buy. Reversing the side reverses the inventory adjustment.
- **Execution.** Lower offers win buys and higher bids win sells. Earlier receipt breaks price ties. A changed leader requires the workstation user to review prices again. A non-best choice requires a rationale.
- **Measurement.** Dealer win rate is fills divided by quotes received. The response rate uses invitations as the denominator. [Execution quality](docs/execution-quality-dashboard.md) includes slippage, price dispersion, cover distance and missed savings.

## Engineering decisions

| Problem | Implementation |
| --- | --- |
| Two trades reach one RFQ concurrently | PostgreSQL locks the RFQ first, then the chosen quote. A unique constraint enforces one fill. The [concurrency test](backend/src/test/java/com/bondworks/TradingWorkflowTest.java) waits until both competing requests reach the lock. |
| An execution response is lost | The API stores the successful response for 24 hours. The same user, key and request return the same trade. Changed inputs return a conflict. |
| The backend restarts mid-auction | PostgreSQL stores due times for pending responses. The local timer and recovery worker claim the same invitation under the RFQ lock. |
| A browser reconnects or misses a quote | STOMP notifications trigger a refresh of the persisted board. Polling provides a fallback. |
| Kafka is unavailable | A transactional outbox retries publication until acknowledgement. Redpanda receives events independently of pricing and replay. Consumers must tolerate duplicates. |
| Quotes expire after execution | An [execution snapshot](backend/src/main/java/com/bondworks/execution/ExecutionEvidence.java) preserves eligible prices and costs. A separate ordered audit log records lifecycle events. |

Java 21 and Spring Boot handle execution, PostgreSQL and Flyway manage state, and Redis caches quote boards. React and TypeScript power the workstation. Nginx serves the built frontend and proxies the API and WebSocket. See the [system diagram](docs/architecture.md) and [data model](docs/data-model.md).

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

## Reproduce the 50-trade check

Run `.venv/bin/python scripts/verify_market.py` against a local Compose stack after installing the SDK. **This adds 50 simulated trades to the local history.** It submits a $5 million buy and sell for each bond, invites every dealer, then waits six seconds after submission before selecting prices. The script retries each fill and independently checks each export's ranking, dollar costs and replay sequence.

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

## Scope

BondWorks is a local simulator. It uses shared demo identities, seeded market context and simulated TRACE-like prints. Prices, yields, response delays and inventory are illustrative. It has no live routing, clearing or settlement connection. [Data sources and limits](docs/data-strategy.md) · [Local fixtures](data/README.md) · [License](LICENSE)
