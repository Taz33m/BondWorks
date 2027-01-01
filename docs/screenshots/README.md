# Workstation screenshots

These are unedited Chromium captures from the [successful workstation job](https://github.com/Taz33m/BondWorks/actions/runs/53183020756) at [a9a08ce](https://github.com/Taz33m/BondWorks/commit/a9a08ce50801f38a26a123bac415f794c56b841c). The test started the Compose stack, logged in as the demo trader and executed a simulated trade.

| Screen | What to look for |
| --- | --- |
| [Desk overview](00-overview.png) | Bond search and seeded Treasury curve |
| [New RFQ](01-new-rfq-ticket.png) | Seven dealers invited to quote on a $5 million buy |
| [Quote board](02-live-rfq-blotter.png) | Five active offers, including the leading Citi price |
| [Execution report](03-trade-analytics.png) | JPM fills the order at rank three |
| [Audit log](04-audit-log.png) | The same RFQ, filtered by ID |
| [Dealer performance](05-dealer-performance.png) | Win rates include dealers that quoted without winning |

The [browser test](../../frontend/e2e/workstation.spec.ts) writes fresh PNGs to `frontend/captures`. Follow the [test instructions](../../README.md#tests) to reproduce the flow. Dates, IDs and which quotes are still active can change across runs.

The [original design mockups](../reference/stitch_institutional_rfq_trading_workstation) are kept separately.
