# Workstation screenshots

These unedited Chromium captures show the [workstation at 74ee658](https://github.com/Taz33m/BondWorks/commit/74ee6582b787979397a273fd620c02ac76c94dbc). Playwright drove a local Vite production preview backed by Spring Boot, PostgreSQL and Redis. It logged in as the demo trader and executed the simulated trade below.

| Screen | What to look for |
| --- | --- |
| [Desk overview](00-overview.png) | Compare dated rates and the 10Y minus 2Y slope |
| [New RFQ](01-new-rfq-ticket.png) | See each scripted spread, planned delay and lifetime alongside the simulated prints |
| [Quote board](02-live-rfq-blotter.png) | Compare the estimated dollar cost of five active offers against the leading Citi price |
| [Execution report](03-trade-analytics.png) | JPM fills at rank three. Compare its observed response time with the programmed 286 ms delay |
| [Audit log](04-audit-log.png) | The same RFQ, filtered by ID |
| [Dealer performance](05-dealer-performance.png) | Compare responses per invitation, wins per quote and the 95th percentile of observed delays |

## Follow the $5 million order

On the ticket, six simulated prints total $15 million in face value. Their volume-weighted average price is 101.173233. The report recalculates that benchmark at the point of execution. Expand **Inspect the tape benchmark** in the workstation to see each print and its weight.

The audit log follows the same request. Match its ID to the one on the live board. The report records five eligible offers from seven invitations. Barclays was scheduled to answer after 4.8 seconds, later than the fill, and Deutsche Bank was scripted to stay silent.

## Reproduce the captures

The [browser test](../../frontend/e2e/workstation.spec.ts) writes fresh PNGs to `frontend/captures`. Follow the [test instructions](../../README.md#tests) to reproduce the flow. Dates, IDs and which quotes are still active can change across runs.

The [original design mockups](../reference/stitch_institutional_rfq_trading_workstation) are kept separately.
