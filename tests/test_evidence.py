import json
import subprocess
import sys
from decimal import Decimal
from pathlib import Path

import pytest

from scripts.verify_evidence import verify_snapshot


def snapshot():
    offer = {"received_at": "2027-01-01T12:00:00.000001Z", "expires_at": "2027-01-01T12:00:03Z"}
    return {
        "schema_version": 1, "dealer": "B", "reason_code": "SIZE_CAPACITY", "mid_price": 100,
        "requested_at": "2027-01-01T11:59:55Z",
        "simulated": True, "trade_id": "example", "side": "SELL", "quantity": 5_000_000,
        "executed_at": "2027-01-01T12:00:01Z", "expires_at": "2027-01-01T12:00:05Z",
        "invited": 3, "selected_quote_id": "b", "execution_price": Decimal("100.01"),
        "analytics": {
            "trade_id": "example", "selected_quote_rank": 2, "missed_savings_usd": 500,
            "best_quote_id": "a", "best_quote_price": Decimal("100.02"), "competition_status": "COMPETITIVE",
            "slippage_bps": -1, "spread_paid_bps": 1, "quote_dispersion_bps": 1, "cover_quote_id": "a",
            "cover_price": Decimal("100.02"), "cover_distance_bps": 1, "price_improvement_vs_cover_usd": 0,
        },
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


@pytest.mark.parametrize("field", [
    "trade_id", "best_quote_id", "cover_price", "spread_paid_bps", "slippage_bps",
    "quote_dispersion_bps", "price_improvement_vs_cover_usd", "competition_status",
])
def test_inconsistent_report_fields_are_named(field):
    record = snapshot()
    record["analytics"][field] = 42
    with pytest.raises(RuntimeError, match=field):
        verify_snapshot(record)


def test_single_quote_has_no_cover():
    record = snapshot()
    record.update(quotes=record["quotes"][1:], reason_code=None)
    record["quotes"][0].update(rank=1, cost_vs_best_usd=0)
    record["analytics"].update(
        selected_quote_rank=1, missed_savings_usd=0, best_quote_id="b", best_quote_price=Decimal("100.01"),
        competition_status="INSUFFICIENT_COMPETITION", quote_dispersion_bps=None, cover_quote_id=None,
        cover_price=None, cover_distance_bps=None, price_improvement_vs_cover_usd=None,
    )
    verify_snapshot(record)


def test_cli_reports_every_file_and_fails_if_any_are_invalid(tmp_path):
    valid = tmp_path / "valid.json"
    valid.write_text(json.dumps(snapshot(), default=str))
    malformed = tmp_path / "bad.json"
    malformed.write_text('{"quotes": []}')
    script = Path(__file__).resolve().parents[1] / "scripts/verify_evidence.py"
    result = subprocess.run([sys.executable, "-I", "-S", str(script), malformed, valid],
                            capture_output=True, text=True)
    assert result.returncode == 1
    assert "PASS" in result.stdout and "example" in result.stdout
    assert "FAIL" in result.stderr and "Traceback" not in result.stderr


def test_observed_latency_is_independent_of_simulated_delay():
    record = snapshot()
    record["quotes"][0].update(latency_ms=286, received_at="2027-01-01T12:00:00.000500Z", observed_latency_ms=5001)
    verify_snapshot(record)
    record["quotes"][0]["observed_latency_ms"] = 286
    with pytest.raises(RuntimeError, match="observed latency"):
        verify_snapshot(record)


def tape_snapshot():
    record = snapshot()
    sample = dict(bond_id="bond", source="SIM_MODEL", side="SELL", created_at="2027-01-01T11:59:59Z")
    record.update(schema_version=2, bond_id="bond", tape_prints=[
        dict(sample, id="p2", printed_at="2027-01-01T11:59:55Z", quantity=3, price=101),
        dict(sample, id="p1", printed_at="2027-01-01T11:30:01Z", quantity=1, price=97),
    ])
    record["analytics"].update(tape_window="LAST_30_MINUTES", tape_print_count=2, tape_quantity=4,
                               last_print_at="2027-01-01T11:59:55Z", recent_print_price=101,
                               tape_vwap=100, execution_vs_tape_bps=-1)
    return record


def test_benchmark_uses_face_weighting_and_accepts_empty_and_fallback_samples():
    record = tape_snapshot()
    verify_snapshot(record)
    for i, row in enumerate(record["tape_prints"]):
        row["printed_at"] = f"2027-01-01T11:2{9-i}:00Z"
    record["analytics"].update(tape_window="LAST_10_PRINTS", last_print_at="2027-01-01T11:29:00Z")
    verify_snapshot(record)
    record["tape_prints"] = []
    record["analytics"].update(tape_window="NO_PRINTS", tape_print_count=0, tape_quantity=0,
                               last_print_at=None, recent_print_price=None, tape_vwap=None, execution_vs_tape_bps=None)
    verify_snapshot(record)


@pytest.mark.parametrize("change, reason", [
    ({"price": 103}, "tape_vwap"), ({"quantity": 5}, "tape_quantity"),
    ({"printed_at": "2027-01-01T11:30:00Z"}, "mixed tape windows"),
    ({"created_at": "2027-01-01T12:00:02Z"}, "unavailable"),
    ({"id": "p2"}, "duplicate print"), ({"bond_id": "other"}, "unrelated bond"),
])
def test_inconsistent_tape_inputs_are_detected(change, reason):
    record = tape_snapshot()
    record["tape_prints"][1].update(change)
    with pytest.raises(RuntimeError, match=reason):
        verify_snapshot(record)
