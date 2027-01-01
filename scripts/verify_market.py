#!/usr/bin/env python3
"""Exercise both sides of every seeded bond against the local simulator.

Creates 50 simulated trades on an unmodified seed. Uses only local HTTP APIs.
"""
from __future__ import annotations

import os
import time
from collections import Counter
from uuid import uuid4

import httpx

from bondworks import Client


if __package__:
    from .verify_evidence import require, verify_snapshot
else:
    from verify_evidence import require, verify_snapshot


def main() -> None:
    port = int(os.getenv("BACKEND_PORT", "8080"))
    base = f"http://127.0.0.1:{port}"
    key = os.getenv("BONDWORKS_DEMO_API_KEY", "demo-bondworks-local-key")
    with Client(api_key=key, base_url=base) as client, httpx.Client(
        base_url=base + "/api/", headers={"X-API-Key": key}, timeout=15
    ) as api:
        bonds = api.get("bonds").raise_for_status().json()
        dealers = api.get("dealers").raise_for_status().json()
        require(len(bonds) == 25 and len(dealers) == 7, "Expected the 25-bond, 7-dealer seed")
        requests = []
        for bond in bonds:
            for side in ("BUY", "SELL"):
                params = {"bond_id": bond["id"], "side": side, "quantity": 5_000_000}
                panel = api.get("rfqs/recommendations", params=params).raise_for_status().json()
                require({d["id"] for d in panel} == {d["id"] for d in dealers}, bond["code"])
                requests.append(client.create_rfq(
                    bond_code=bond["code"], side=side, dealers=[d["code"] for d in panel],
                    time_in_force_seconds=90,
                ))
        # Let slower dealers respond to the final RFQ before executing the batch.
        time.sleep(6)
        wins = Counter()
        for rfq in requests:
            board = client.get_board(rfq.id)
            require(board.is_open and board.side == rfq.side, rfq.id)
            best = board.best_quote()
            retry_key = str(uuid4())
            trade = client.execute_quote(rfq.id, best.id, idempotency_key=retry_key, expected_best_quote_id=best.id)
            retry = client.execute_quote(rfq.id, best.id, idempotency_key=retry_key, expected_best_quote_id=best.id)
            require(trade.trade_id == retry.trade_id, f"{rfq.id}: retry was not idempotent")
            record = client.get_execution_evidence(trade.trade_id)
            verify_snapshot(record)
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
            wins[rfq.side, best.dealer] += 1

        print(f"Verified {len(requests)} trades, retries, execution snapshots and replays")
        print("Dealer  BUY  SELL")
        for dealer in sorted(d["code"] for d in dealers):
            print(f"{dealer:6} {wins['BUY', dealer]:3} {wins['SELL', dealer]:5}")
        require(len({dealer for _, dealer in wins}) > 1, "One dealer won every RFQ")


if __name__ == "__main__":
    main()
