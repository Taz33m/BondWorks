# API

## Auth

`POST /api/auth/demo-login`

```json
{ "email": "trader@demo.com" }
```

Use the returned token in `Authorization: Bearer <token>`. The local SDK sends `X-API-Key` with the configured demo trader key. `GET /api/auth/me` returns the current user’s ID, email, name, and role.

## Browse the market in Python

`list_bonds()` and `list_dealers()` return typed catalog entries. Use a bond ID to preview the same dealer ranking and size premiums as the workstation. This example makes only read requests.

```python
from decimal import Decimal
from bondworks import Client

with Client() as desk:
    bond = next(b for b in desk.list_bonds() if b.code == "TX-2033")
    for dealer in desk.recommendations(bond.id, side="SELL", quantity=Decimal("15000000.50")):
        print(dealer.code, dealer.score, dealer.size_premium_bps, dealer.rationale)
```

### Market tape

`GET /api/bonds/{id}/tape` returns a pre-trade preview for one bond. It includes `as_of`, the complete `tape_prints` sample, window, count, total quantity, VWAP and latest print. The same calculation runs again at execution. Older prices can leave the 30-minute window between these two requests. An empty tape has a null VWAP. An unknown bond returns HTTP 404. The separate `GET /api/bonds/{id}/market-prints` endpoint returns the latest 50 eligible observations independent of the benchmark window.

In Python, `desk.market_prints(bond.id)` returns recent observations. Use `sample = desk.tape_preview(bond.id)` for the benchmark and `sample.cost_bps("BUY", quote.price)` to compare a price against that sample using decimal arithmetic. Positive values indicate a higher cost on either side. Missing benchmarks return `None`. The age of the latest print at sampling is `sample.age`.

## RFQ

`GET /api/rfqs/recommendations?bond_id={uuid}&side=BUY&quantity=5000000` returns the ranked dealer list. The scores use sector history when available, then all-sector history or the dealer profile.

For inventory-priced bonds, the simulator increases the weight on historical size capacity from 10% at $5 million to 25% at $25 million, reducing historical price quality by the same weight. The interpolation is linear and capped at both ends. The `capacity_weight` field reports the resulting fraction. The quoted spread also incorporates a `size_premium_bps` of four times that interpolation fraction times (1 − dealer profile capacity). A dealer with 0.80 capacity adds 0.40 bps for a $15 million request. These are illustrative simulation assumptions. The scripted Treasury keeps its fixed spreads, zero premium and neutral inventory score.

For each scripted dealer, the recommendation includes a `script` object with `responds`, `delay_ms`, `spread_bps` and `ttl_seconds`. A null lifetime means the quote lasts until RFQ expiry. No quote can outlive the request. DB stays silent and has no delay or spread. The score describes dealer history. The schedule determines the demo response. Actual arrival can differ from the planned delay under load.

`POST /api/rfqs`

```json
{
  "bond_code": "UST-10Y-2036",
  "side": "BUY",
  "quantity": 5000000,
  "dealer_codes": ["CITI", "JPM", "GS"],
  "time_in_force_seconds": 30
}
```

You can also supply `bond_id` and `dealer_ids` using UUIDs. A request needs a positive quantity with at most two decimal places and at least one known dealer. Duplicate invitations are collapsed. An unknown dealer rejects the whole request. The optional `settlement_date` uses YYYY-MM-DD and defaults to the next calendar day.

`GET /api/rfqs` lists the latest 20 requests. `GET /api/rfqs/{id}` returns the RFQ and invited dealers. `GET /api/rfqs/{id}/quotes` returns responses ordered by receipt time, dealer code, and quote ID. Execution uses that same order to break price ties.

### Search and page through history

`GET /api/rfqs/page` and `GET /api/trades/page` return an `items` array and a `next_before` cursor. Pass the returned UUID as `before` to continue. A null cursor marks the end. Keep the search term unchanged between pages. Limits range from 1 to 100, with defaults of 20 requests and 50 trades.

```http
GET /api/trades/page?search=UST-10Y&limit=10
GET /api/rfqs/page?search=SELL&limit=25
```

Search matches a literal substring without regard to case. It covers RFQ ID, bond code, ticker, issuer and side. Trades also support trade ID, dealer code and dealer name. Results sort newest first by creation or execution time, then UUID descending. Newer arrivals appear when you reload the first page. Request status and prices reflect the time of each read.

In Python, `client.iter_rfqs(search="SELL")` and `client.iter_trades(search="JPM")` load more pages as needed. Each iterator accepts an optional `page_size` and checks descending order across page boundaries. Use `entry.id` for the trade ID and `entry.rfq_id` for its replay.

### Live board

`GET /api/rfqs/{id}/board` returns the RFQ fields, invited `dealers`, ordered `quotes` and the database timestamp `as_of`. The server reads all three datasets from one repeatable-read snapshot and evaluates deadlines at the same instant. A missing RFQ returns HTTP 404. Use this endpoint after a notification or reconnect. Each execution still checks the current state under the RFQ lock.

In Python, `client.get_board(rfq_id)` returns a `LiveBoard`. Its `best_quote()` uses the RFQ side and preserves receipt order on ties. The SDK estimates quote lifetimes using elapsed time since the server sample. `wait_for_quotes` returns the latest quotes on reaching the active count, closing the RFQ or reaching the polling deadline. It limits each HTTP timeout to the remaining budget. A zero timeout returns an empty list immediately.

`execute_best_quote` sends the reviewed leader with the order. To replay a lost response, reuse the original quote ID, expected best ID and key with `execute_quote`. Reading a new board after a successful fill will show a closed RFQ.

## Cancel

`POST /api/rfqs/{id}/cancel` cancels an open RFQ and deactivates its quotes. Another cancellation returns the cancelled RFQ. An executed or expired RFQ returns HTTP 409. Only the owner or a demo administrator can cancel or execute an RFQ.

## Execute

`POST /api/rfqs/{id}/execute`

Send a unique key for each execution. For 24 hours, retrying the same successful request with that key returns the original response. Reusing it with a different quote or rationale returns HTTP 409. The database enforces a single trade per RFQ even after key expiry.

```text
Idempotency-Key: any-client-generated-key
```

Pass the chosen quote ID in the request body.

```json
{ "quote_id": "quote-uuid" }
```

If the selected quote ranks below first, include one of `FASTER_RESPONSE`, `RELATIONSHIP_COVERAGE`, `SETTLEMENT_RELIABILITY`, `SIZE_CAPACITY`, `NEGOTIATED_IMPROVEMENT` or `OTHER` as `reason_code`. For `OTHER`, supply a nonblank `reason_text`. The other choices accept optional details. Text is trimmed and limited to 1,000 characters. Invalid rationales return HTTP 422 and leave the key available for the corrected request.

```json
{
  "quote_id": "quote-uuid",
  "reason_code": "SETTLEMENT_RELIABILITY",
  "reason_text": "JPM selected over best price because of settlement reliability."
}
```

To require the best quote you reviewed, pass its UUID as `expected_best_quote_id`. If the leader changes, execution returns HTTP 409 with `BEST_QUOTE_CHANGED`. Refresh the board before submitting a new decision.

## Execution evidence

`GET /api/trades/{id}` includes the stored `evidence` object or `null` for historical trades without a snapshot. `GET /api/trades/{id}/evidence` downloads that object as JSON. The download returns HTTP 404 with `SNAPSHOT_UNAVAILABLE` when an older trade has no capture.

All versions include the trade and RFQ IDs, side, quantity, price, selected quote ID, execution time, simulated mid, invitation count, any rationale, and analytics. The `quotes` array contains only executable prices in rank order. Each row includes the quote ID, dealer, spread, model latency, observed response time on newer reports, receipt and expiry timestamps, and cost above the best price. All prices are per $100 of face value. The opportunity cost is the absolute price difference multiplied by quantity and divided by 100, rounded to cents.

Schema version 2 adds `bond_id` and `tape_prints`. These are the exact rows used to calculate the tape VWAP, newest first. Each carries its source, price, quantity, side, bond ID, print timestamp and database creation timestamp. Empty samples use `[]` with null benchmark prices. The verifier checks the window, time eligibility, sample size, volume, VWAP and signed execution cost. Reports from version 1 still verify without a tape sample. Their original bytes are unchanged.

## Market Context

`GET /api/market/context`

Returns:

```json
{
  "market_status": "OPEN",
  "rates_regime": "Stable",
  "yield_curve": [{ "tenor": "10Y", "rate": 4.18 }],
  "reference_rates": [{ "rate_type": "SOFR", "value": 3.66 }]
}
```

The `/api/market/context`, `/api/market/yield-curve` and `/api/market/reference-rates` endpoints accept an optional effective date such as `?as_of=2026-04-28`. The default is the database's current date. Future dates return HTTP 400. The curve uses one observation date. Each reference series uses its own latest date on or before the cutoff. For multiple sources on one date, the last imported observation wins, with source name breaking ties. Historical queries use observation dates and may include subsequent corrections. The `OPEN` and `Stable` labels are fixed demo values.

The SDK preserves decimal rates and reports the age of each series in calendar days from the requested cutoff. A missing series, missing tenor or spread across different curve dates returns `None`.

```python
from datetime import date
from bondworks import Client

with Client() as client:
    snapshot = client.market_context(date(2026, 4, 28))
    print(snapshot.spread_bps("10Y", "2Y"))
    print(snapshot.reference_age("SOFR"))
```

## Audit

`GET /api/audit-events` returns the newest 300 matching events. Use `search` for an RFQ ID, actor, or payload text and `event_type` for an exact event filter. Each row contains a structured JSON payload. For older records, call `GET /api/audit-events/page?limit=100` with the same filters. The result includes `events` and `next_before`. Pass the latter as `before` on the next call, leaving filters unchanged. A null cursor marks the end. The page size defaults to 100 and accepts values from 1 to 300. Events are returned ordered by descending event order. Cursors and event order are decimal strings to preserve full precision.

The workstation pauses live refresh while browsing older records. CSV Export includes all loaded matches, with UTC timestamps, full IDs and event order. Select an entity ID to replay its RFQ. Return to live feed restarts from the latest events.

The Python SDK supports both chronological replay and lazy, newest-first audit queries. The following example uses the ID of an existing RFQ.

```python
from bondworks import Client

with Client() as desk:
    replay = desk.get_replay(rfq_id)
    for step in replay.events:
        print(step.sequence, step.summary)
    for event in desk.iter_audit_events(search=rfq_id, event_type="TRADE_CREATED"):
        print(event.created_at, event.actor, event.entity_id)
```

## Event Replay

`GET /api/event-replay/rfqs/{rfqId}`

Returns an ordered RFQ lifecycle replay from persisted audit events:

```json
{
  "rfq": {
    "id": "cccccccc-0000-0000-0000-000000000001",
    "status": "EXECUTED",
    "bond_code": "UST-10Y-2036",
    "quote_count": 4,
    "trade_count": 1
  },
  "phase_order": ["RFQ", "QUOTES_RECEIVED", "EXECUTION", "ANALYTICS", "AUDIT"],
  "events": [
    {
      "sequence": 1,
      "occurred_at": "2026-04-29T01:00:00Z",
      "phase": "RFQ",
      "event_type": "RFQ_CREATED",
      "entity_type": "RFQ",
      "actor": "Demo Trader",
      "summary": "RFQ opened and stored",
      "payload": {}
    }
  ]
}
```

See [event-replay.md](event-replay.md) for the replay workflow and phase model.

## Execution Quality

`GET /api/execution-quality`

Returns historical transaction-cost analytics for the execution quality dashboard:

```json
{
  "summary": {
    "total_trades": 2,
    "avg_slippage_bps": 2.87,
    "avg_cover_distance_bps": 0.79,
    "avg_quote_dispersion_bps": 3.56,
    "total_missed_savings_usd": 0
  },
  "slippage_over_time": [
    {
      "bucket": "2026-04-29T01:00:00Z",
      "bond_code": "UST-10Y-2036",
      "dealer": "CITI",
      "slippage_bps": 5.74
    }
  ],
  "dealer_win_rate": [],
  "quote_dispersion_by_instrument_type": [],
  "dealer_latency_distribution": [],
  "best_vs_executed_quote_history": [],
  "missed_savings_leaderboard": []
}
```

See [execution-quality-dashboard.md](execution-quality-dashboard.md) for the product workflow and metric definitions.
