# Demo Script

Open with:

> This is BondWorks Lite, a simulated fixed-income RFQ execution workstation.

1. Start on New RFQ, select `UST 4.25 2036`, BUY, `$5MM`, seven dealers.
2. Point out recommended dealers and inventory axes.
3. Submit RFQ.
4. Explain that the demo uses fixed dealer spreads and delays. JPM is scheduled first, CITI offers the best price, BARC expires after three seconds, and DB does not respond.
5. Execute best quote, or intentionally execute non-best quote to show best-execution rationale.
6. Open analytics: selected quote rank, cover price, tape VWAP, slippage, spread paid, missed savings, latency.
7. Open Audit Log: RFQ created, sent to dealers, quote received, rationale submitted, trade created, analytics generated.
8. Compare BUY and SELL requests for `TX-2033` to show how simulated inventory changes the ranking. Show the architecture diagram and SDK snippet.
