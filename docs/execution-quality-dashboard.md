# Historical Execution Quality Dashboard

The historical execution quality dashboard turns completed RFQs into desk-level execution intelligence. It is the post-MVP view for answering whether the simulator is producing believable best-execution evidence over time, not just on a single trade.

## Product Goals

- Show historical slippage and cover-distance trends.
- Compare dealer win rates and latency behavior.
- Surface quote dispersion by instrument type.
- Track best quote versus executed quote history.
- Rank counterparties by missed savings.

## Backend Endpoint

`GET /api/execution-quality`

The endpoint reads from persisted trade lifecycle tables:

- `trades`
- `quotes`
- `execution_analytics`
- `rfq_dealers`
- `bonds`
- `dealers`

No new warehouse table is required for v1. The summary includes all trades. The slippage chart shows the latest 100 in chronological order, and the comparison table shows the latest 50, newest first. The workstation refreshes every five seconds.

## Response Shape

```json
{
  "summary": {
    "total_trades": 12,
    "avg_slippage_bps": 4.8,
    "avg_cover_distance_bps": 0.9,
    "avg_quote_dispersion_bps": 3.5,
    "total_missed_savings_usd": 1850.25
  },
  "slippage_over_time": [],
  "dealer_win_rate": [],
  "quote_dispersion_by_instrument_type": [],
  "dealer_latency_distribution": [],
  "best_vs_executed_quote_history": [],
  "missed_savings_leaderboard": []
}
```

## UI Workflow

Navigate to `/quality` from the sidebar.

The screen includes:

- Summary strip for total trades, average slippage, average cover distance, and missed savings.
- Slippage over time line chart.
- Dealer win-rate chart.
- Quote dispersion by instrument type.
- Dealer latency distribution.
- Missed savings leaderboard.
- Best versus executed quote history table with links back to individual trade analytics.

## Interpretation

Both dealer dashboards calculate win rate as 100 times executed quotes divided by all quotes from that dealer. An invitation without a response counts toward RFQs sent and contributes no quote. The API preserves zero for an individual dealer's win rate without quotes. The dealer table shows a dash when the denominator is empty. The aggregate rate uses total wins and total quotes before rounding.

The response rate counts invitations that generated at least one quote. A follow-up quote on one invitation counts once toward responses. `primary_counterparty` identifies the dealer with the most executed quotes. Equal fill counts resolve alphabetically and no fills leave it null.

The model delay is the programmed wait for a dealer. The summary field `avg_execution_latency_ms` retains its original name and reports the mean programmed delay across all quotes, rounded once. Observed latency measures RFQ creation through recorded quote receipt, including processing and scheduling time. The P95 is the first observed latency at or above the 95th percentile in sorted order. Times include the illustrative historical seed. No quotes means no measured times or spreads.

- Slippage measures execution versus simulated mid-market.
- Cover distance measures how close the executed price was to the next-best quote.
- Quote dispersion captures how wide the dealer competition was.
- Missed savings is zero when the selected quote was best and positive when the trader paid up versus the best available quote.

All figures describe the local simulation. Observed timing varies with machine load.
