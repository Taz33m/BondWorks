#!/usr/bin/env python3
"""Exercise both sides of every seeded bond against the local simulator.

Creates 50 simulated trades on an unmodified seed. Uses only local HTTP APIs.
"""
from __future__ import annotations

import argparse
import json
import os
import time
from collections import Counter
from decimal import Decimal
from pathlib import Path
from uuid import UUID, uuid4

from bondworks import Client

if __package__:
    from .verify_evidence import require, verify_snapshot
else:
    from verify_evidence import require, verify_snapshot


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence-dir", type=Path, help="Save the verified JSON reports to this directory")
    evidence_dir = parser.parse_args().evidence_dir
    if evidence_dir:
        evidence_dir.mkdir(parents=True, exist_ok=True)
    port = int(os.getenv("BACKEND_PORT", "8080"))
    base = f"http://127.0.0.1:{port}"
    key = os.getenv("BONDWORKS_DEMO_API_KEY", "demo-bondworks-local-key")
    with Client(api_key=key, base_url=base) as client:
        context = client.market_context()
        require(context == client.market_context(context.as_of), "dated market lookup changed")
        require(context.spread_bps("10Y", "2Y") == Decimal("-27"), "unexpected seeded curve")
        require(context.reference_age("SOFR") is not None, "missing seeded SOFR")
        bonds = client.list_bonds()
        dealers = client.list_dealers()
        require(len(bonds) == 25 and len(dealers) == 7, "Expected the 25-bond, 7-dealer seed")
        requests = []
        previews = {}
        scripts = {}
        for bond in bonds:
            preview = client.tape_preview(bond.id)
            require(preview.tape_print_count == len(preview.tape_prints) > 0, bond.code)
            require(client.market_prints(bond.id)[0].id == preview.tape_prints[0].id, bond.code)
            previews[bond.code] = preview
            for side in ("BUY", "SELL"):
                panel = client.recommendations(bond.id, side=side, quantity=5_000_000)
                require({d.id for d in panel} == {d.id for d in dealers}, bond.code)
                require(all(0 <= d.score <= 100 and d.size_premium_bps == 0 for d in panel), bond.code)
                require(all(d.scripted == (bond.code == "UST-10Y-2036") for d in panel), bond.code)
                require(all((d.script is not None) == d.scripted for d in panel), bond.code)
                if bond.code == "UST-10Y-2036":
                    scripts[side] = {d.code: d.script for d in panel if d.script.responds}
                requests.append(client.create_rfq(
                    bond_code=bond.code, side=side, dealers=[d.code for d in panel],
                    time_in_force_seconds=90,
                ))
        # Let slower dealers respond to the final RFQ before executing the batch.
        time.sleep(6)
        fills = {}
        wins = Counter()
        for rfq in requests:
            board = client.get_board(rfq.id)
            require(board.is_open and board.side == rfq.side, rfq.id)
            if rfq.bond_code == "UST-10Y-2036":
                plans = scripts[rfq.side]
                require({q.dealer for q in board.quotes} == plans.keys(), "scripted dealer set mismatch")
                for quote in board.quotes:
                    plan = plans[quote.dealer]
                    require((quote.spread_bps, quote.latency_ms) == (plan.spread_bps, plan.delay_ms),
                            f"{quote.dealer}: spread or delay differs from ticket")
            best = board.best_quote()
            retry_key = str(uuid4())
            trade = client.execute_quote(rfq.id, best.id, idempotency_key=retry_key, expected_best_quote_id=best.id)
            retry = client.execute_quote(rfq.id, best.id, idempotency_key=retry_key, expected_best_quote_id=best.id)
            require(trade.trade_id == retry.trade_id, f"{rfq.id}: retry was not idempotent")
            fills[rfq.id] = trade.trade_id
            raw = client.download_execution_evidence(trade.trade_id)
            record = json.loads(raw, parse_float=Decimal)
            require(record["trade_id"] == trade.trade_id and record["rfq_id"] == rfq.id, "unrelated evidence")
            require(record["schema_version"] == 2, "expected a tape-backed report")
            verify_snapshot(record)
            metrics = record["analytics"]
            preview = previews[rfq.bond_code]
            # An old print can age out while the RFQ is open.
            if [row.id for row in preview.tape_prints] == [row["id"] for row in record["tape_prints"]]:
                require(preview.cost_bps(rfq.side, best.price) == metrics["execution_vs_tape_bps"],
                        f"{rfq.bond_code}: preview and execution disagree")
            require(metrics["tape_print_count"] > 0 and metrics["tape_vwap"] > 0,
                    f"{rfq.bond_code}: missing seeded benchmark")
            require(record["selected_quote_id"] == best.id and trade.selected_quote_rank == 1, rfq.id)
            replay = client.get_replay(rfq.id)
            require(replay.rfq.id == rfq.id and replay.rfq.status == "EXECUTED", rfq.id)
            events = replay.events
            require([e.sequence for e in events] == list(range(1, len(events) + 1)), rfq.id)
            require([e.event_type for e in events][-3:] ==
                    ["QUOTE_EXECUTED", "TRADE_CREATED", "ANALYTICS_GENERATED"], rfq.id)
            require(sum(e.event_type == "TRADE_CREATED" for e in events) == 1, rfq.id)
            audit = list(client.iter_audit_events(search=rfq.id, page_size=5))
            require([e.event_type for e in reversed(audit)] == [e.event_type for e in events],
                    f"{rfq.id}: audit page order differs from replay")
            if evidence_dir:
                with (evidence_dir / f"bondworks-{UUID(trade.trade_id)}.json").open("xb") as file:
                    file.write(raw)
            wins[rfq.side, best.dealer] += 1

        # Walk past both legacy list limits, even with earlier trades in the database.
        pending_requests, pending_trades = set(fills), set(fills)
        for request in client.iter_rfqs(page_size=11):
            if request.id in pending_requests:
                require(request.status == "EXECUTED", "history contains an unfilled request")
                pending_requests.remove(request.id)
            if not pending_requests:
                break
        for entry in client.iter_trades(page_size=13):
            if entry.rfq_id in pending_trades:
                require(fills[entry.rfq_id] == entry.id, "trade history differs from the execution")
                pending_trades.remove(entry.rfq_id)
            if not pending_trades:
                break
        require(not pending_requests and not pending_trades, "history omitted a request or trade")
        print(f"Verified {len(requests)} trades, retries, execution snapshots and replays")
        print("Dealer  BUY  SELL")
        for dealer in sorted(d.code for d in dealers):
            print(f"{dealer:6} {wins['BUY', dealer]:3} {wins['SELL', dealer]:5}")
        require(len({dealer for _, dealer in wins}) > 1, "One dealer won every RFQ")


if __name__ == "__main__":
    main()
