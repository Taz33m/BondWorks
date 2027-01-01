from datetime import date
from decimal import Decimal

from bondworks import Client


def test_bond_and_dealer_catalogs_preserve_dates_and_decimals(monkeypatch):
    routes = {
        "/api/bonds": dict(id="b", code="TX-2033", ticker="TX", issuer="Texas", sector="Municipal",
                           rating=None, currency="USD", maturity_date="2033-02-01", mid_price="100.000001",
                           face_value=100, coupon="4.50", mid_yield=None),
        "/api/dealers": dict(id="d", code="D", name="Dealer", personality="balanced", avg_latency_ms=200,
                             base_spread_bps="6.7", response_probability="0.9", size_capacity=".8", aggressiveness=".9"),
    }
    with Client() as desk:
        monkeypatch.setattr(desk, "_request", lambda method, path: [routes[path]])
        bond = desk.list_bonds()[0]
        assert bond.maturity_date == date(2033, 2, 1)
        assert bond.mid_price == Decimal("100.000001") and bond.mid_yield is None
        assert desk.list_dealers()[0].response_probability == Decimal("0.9")


def test_recommendation_uses_exact_size_and_returns_explanation(monkeypatch):
    def reply(method, path, params):
        assert (method, path) == ("GET", "/api/rfqs/recommendations")
        assert params == {"bond_id": "b", "side": "SELL", "quantity": "15000000.50"}
        return [dict(id="d", code="D", name="Dealer", score=76, stance="NEUTRAL", scripted=False,
                     inventory_fit=".5", response_rate=".8", capacity_weight=".175",
                     size_premium_bps=".4", rationale="Neutral inventory")]

    with Client() as desk:
        monkeypatch.setattr(desk, "_request", reply)
        pick = desk.recommendations("b", side="sell", quantity=Decimal("15000000.50"))[0]
        assert pick.size_premium_bps == Decimal("0.4") and pick.rationale == "Neutral inventory"
