from decimal import Decimal

import pytest

from scripts.verify_market import verify_snapshot


def snapshot():
    offer = {"received_at": "2027-01-01T12:00:00.000001Z", "expires_at": "2027-01-01T12:00:03Z"}
    return {
        "simulated": True, "trade_id": "example", "side": "SELL", "quantity": 5_000_000,
        "executed_at": "2027-01-01T12:00:01Z", "expires_at": "2027-01-01T12:00:05Z",
        "invited": 3, "selected_quote_id": "b", "execution_price": Decimal("100.01"),
        "analytics": {"selected_quote_rank": 2, "missed_savings_usd": 500},
        "quotes": [
            dict(offer, quote_id="a", rank=1, dealer="A", price=Decimal("100.02"), cost_vs_best_usd=0),
            dict(offer, quote_id="b", rank=2, dealer="B", price=Decimal("100.01"), cost_vs_best_usd=500),
        ],
    }


def test_non_best_bid_export_checks_all_offers():
    record = snapshot()
    verify_snapshot(record)
    record["quotes"][1]["cost_vs_best_usd"] = 400
    with pytest.raises(RuntimeError, match="offer 2"):
        verify_snapshot(record)


def test_snapshot_cannot_include_price_expiring_at_execution():
    record = snapshot()
    record["quotes"][0]["expires_at"] = record["executed_at"]
    with pytest.raises(RuntimeError, match="outside its lifetime"):
        verify_snapshot(record)


def test_equal_prices_use_arrival_time():
    record = snapshot()
    record["quotes"][0].update(price=Decimal("100.01"), received_at="2027-01-01T12:00:00.000002Z")
    with pytest.raises(RuntimeError, match="unexpected price order"):
        verify_snapshot(record)
