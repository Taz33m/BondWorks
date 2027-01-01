#!/usr/bin/env python3
"""Check one or more BondWorks execution exports offline, using only the standard library."""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext
from pathlib import Path


def require(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def instant(value: str) -> datetime:
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    require(parsed.tzinfo is not None, "timestamp requires a timezone")
    return parsed


def amount(value) -> Decimal:
    number = Decimal(str(value))
    require(number.is_finite(), "non-finite number")
    return number


def verify_snapshot(record: dict) -> None:
    """Check internal consistency. This cannot establish authorship or completeness."""
    try:
        with localcontext() as context:
            context.prec = 50
            _verify(record)
    except (KeyError, TypeError, AttributeError, ValueError, InvalidOperation) as error:
        raise RuntimeError(f"malformed evidence: {error}") from error


def _verify(record: dict) -> None:
    require(type(record["schema_version"]) is int and record["schema_version"] in (1, 2) and record["simulated"] is True, "unsupported evidence format")
    require(record["side"] in {"BUY", "SELL"}, "invalid side")
    direction = 1 if record["side"] == "BUY" else -1
    quotes = record["quotes"]
    require(0 < len(quotes) <= record["invited"], "invalid quote count")
    require(len({q["dealer"] for q in quotes}) == len(quotes), "duplicate dealer")
    require(len({q["quote_id"] for q in quotes}) == len(quotes), "duplicate quote")
    prices = [amount(q["price"]) for q in quotes]
    quantity = amount(record["quantity"])
    mid = amount(record["mid_price"])
    require(min(prices) > 0 and quantity > 0 and mid > 0, "non-positive price or face value")
    at = instant(record["executed_at"])
    requested = instant(record["requested_at"])
    require(requested <= at < instant(record["expires_at"]), "outside RFQ lifetime")
    priority = []
    for price, quote in zip(prices, quotes):
        arrived = instant(quote["received_at"])
        require(requested <= arrived <= at < instant(quote["expires_at"]), "quote outside its lifetime")
        if "observed_latency_ms" in quote:
            elapsed = arrived - requested
            micros = (elapsed.days * 86400 + elapsed.seconds) * 1_000_000 + elapsed.microseconds
            require((micros + 500) // 1000 == quote["observed_latency_ms"], "wrong observed latency")
        priority.append((direction * price, arrived, quote["dealer"], quote["quote_id"]))
    require(priority == sorted(priority), "unexpected price order")

    def dollars(delta):
        return (delta * quantity / 100).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)

    def bps(delta):
        return (delta * 10000 / mid).quantize(Decimal(".000001"), rounding=ROUND_HALF_UP)

    for i, (offer, price) in enumerate(zip(quotes, prices), 1):
        cost = dollars(direction * (price - prices[0]))
        require(i == offer["rank"] and cost == amount(offer["cost_vs_best_usd"]), f"offer {i} rank or cost")

    stats = record["analytics"]
    rank = stats["selected_quote_rank"]
    require(type(rank) is int and 1 <= rank <= len(quotes), "invalid rank")
    selected = quotes[rank - 1]
    fill = prices[rank - 1]
    require(fill == amount(record["execution_price"]), "wrong execution price")
    require(selected["quote_id"] == record["selected_quote_id"], "wrong quote")
    require(selected["dealer"] == record["dealer"], "wrong dealer")
    if rank > 1:
        require(isinstance(record["reason_code"], str) and record["reason_code"].strip(), "missing rationale")

    competitive = len(quotes) > 1
    cover = quotes[1 if rank == 1 else 0] if competitive else None
    cover_price = amount(cover["price"]) if cover else None
    expected = {
        "trade_id": record["trade_id"],
        "best_quote_id": quotes[0]["quote_id"],
        "best_quote_price": prices[0],
        "competition_status": "COMPETITIVE" if competitive else "INSUFFICIENT_COMPETITION",
        "missed_savings_usd": dollars(direction * (fill - prices[0])),
        "slippage_bps": bps(direction * (fill - mid)),
        "spread_paid_bps": bps(abs(fill - mid)),
        "quote_dispersion_bps": bps(abs(prices[-1] - prices[0])) if competitive else None,
        "cover_quote_id": cover["quote_id"] if cover else None,
        "cover_price": cover_price,
        "cover_distance_bps": bps(abs(fill - cover_price)) if cover else None,
        "price_improvement_vs_cover_usd": dollars(max(0, direction * (cover_price - fill))) if cover else None,
    }
    if record["schema_version"] == 2:
        expected.update(tape_metrics(record, at, fill, direction))
    for field, value in expected.items():
        actual = stats[field]
        if isinstance(value, Decimal):
            actual = amount(actual)
        elif isinstance(value, datetime):
            actual = instant(actual)
        require(actual == value, f"unexpected {field} (expected {value}, got {actual})")


def tape_metrics(record: dict, at: datetime, fill: Decimal, direction: int) -> dict:
    """Reproduce the selected tape window and the simulator's decimal rounding policy."""
    rows = record["tape_prints"]
    require(isinstance(rows, list), "invalid tape sample")
    if not rows:
        return dict(tape_window="NO_PRINTS", tape_print_count=0, tape_quantity=Decimal(0),
                    last_print_at=None, recent_print_price=None, tape_vwap=None, execution_vs_tape_bps=None)

    cutoff = at - timedelta(minutes=30)
    latest = instant(rows[0]["printed_at"])
    recent = latest >= cutoff
    require(recent or len(rows) <= 10, "too many fallback prints")
    require(len({row["id"] for row in rows}) == len(rows), "duplicate print")
    order = []
    volume = Decimal(0)
    notional = Decimal(0)
    for row in rows:
        printed = instant(row["printed_at"])
        require(printed <= at and instant(row["created_at"]) <= at, "print unavailable at execution")
        require((printed >= cutoff) == recent, "mixed tape windows")
        require(row["bond_id"] == record["bond_id"], "unrelated bond print")
        require(bool(row["source"].strip()) and row["side"] in {"BUY", "SELL"}, "invalid print details")
        order.append((printed, row["id"]))
        price, quantity = amount(row["price"]), amount(row["quantity"])
        require(price > 0 and quantity > 0, "invalid print price or volume")
        volume += quantity
        notional += price * quantity
    require(order == sorted(order, reverse=True), "unexpected tape order")
    vwap = (notional / volume).quantize(Decimal("1e-10"), rounding=ROUND_HALF_UP)
    cost = (direction * (fill - vwap) * 10000 / vwap).quantize(Decimal("1e-6"), rounding=ROUND_HALF_UP)
    return dict(tape_window="LAST_30_MINUTES" if recent else "LAST_10_PRINTS",
                tape_print_count=len(rows), tape_quantity=volume, last_print_at=latest,
                recent_print_price=amount(rows[0]["price"]), tape_vwap=vwap.quantize(Decimal("1e-6"), rounding=ROUND_HALF_UP),
                execution_vs_tape_bps=cost)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reports", nargs="+", type=Path)
    failed = False
    for path in parser.parse_args().reports:
        try:
            report = json.loads(path.read_bytes(), parse_float=Decimal)
            verify_snapshot(report)
            print(f"PASS {path} · {report['trade_id']} · {len(report['quotes'])} quotes checked")
        except (OSError, ValueError, RuntimeError) as error:
            print(f"FAIL {path} · {error}", file=sys.stderr)
            failed = True
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
