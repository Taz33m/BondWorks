from datetime import timedelta
from decimal import Decimal, localcontext

import pytest

from bondworks import Client, TapePreview


def tape():
    common = dict(bond_id="a", source="SIM_MODEL", side="BUY", created_at="2027-01-01T11:58:00Z")
    return dict(bond_id="a", as_of="2027-01-01T12:00:00Z", last_print_at="2027-01-01T11:56:00Z",
                recent_print_price=101, tape_quantity=3, tape_vwap="100.333333",
                tape_window="LAST_30_MINUTES", tape_print_count=2,
                tape_prints=[
                    dict(common, id="p1", price=101, quantity=1, printed_at="2027-01-01T11:56:00Z"),
                    dict(common, id="p2", price=100, quantity=2, printed_at="2027-01-01T11:54:00Z"),
                ])


def test_tape_cost_uses_unrounded_prices_and_the_correct_side(monkeypatch):
    data = tape()
    routes = {"/api/bonds/a/tape": data, "/api/bonds/a/market-prints": data["tape_prints"]}
    with Client() as sdk:
        monkeypatch.setattr(sdk, "_request", lambda method, path: routes[path])
        sample = sdk.tape_preview("a")
        assert sdk.market_prints("a") == sample.tape_prints
        assert sample.age == timedelta(minutes=4)
        with localcontext() as context:
            context.prec = 4
            assert sample.cost_bps("buy", Decimal(101)) == Decimal("66.445183")
            assert sample.cost_bps("SELL", Decimal(101)) == Decimal("-66.445183")
        with pytest.raises(ValueError, match="side"):
            sample.cost_bps("ASK", Decimal(100))
        with pytest.raises(ValueError, match="price"):
            sample.cost_bps("BUY", Decimal("NaN"))


def test_no_prints_do_not_imply_zero_cost_or_zero_age():
    data = tape()
    data.update(tape_prints=[], tape_window="NO_PRINTS", tape_print_count=0,
                tape_quantity=0, tape_vwap=None, recent_print_price=None, last_print_at=None)
    sample = TapePreview.model_validate(data)
    assert sample.age is None
    assert sample.cost_bps("BUY", Decimal(100)) is None
