from datetime import date, datetime, timedelta
from decimal import Decimal, localcontext

import pytest

from bondworks import Client, MarketContext


def test_dated_market_lookup_and_missing_data(monkeypatch):
    calls = []

    def fetch(method, path, *, params):
        calls.append((method, path, params))
        return dict(as_of=params.get("as_of", "2026-05-01"), market_status="OPEN", rates_regime="Stable",
                    yield_curve=[], reference_rates=[])

    with Client() as client:
        monkeypatch.setattr(client, "_request", fetch)
        assert client.market_context().reference_age("SOFR") is None
        assert client.market_context(date(2000, 1, 1)).spread_bps("10Y", "2Y") is None
        with pytest.raises(TypeError, match="date"):
            client.market_context(datetime(2025, 4, 28))
    assert calls == [("GET", "/api/market/context", {}), ("GET", "/api/market/context", {"as_of": "2000-01-01"})]


def test_rate_ages_use_independent_effective_dates_and_spreads_preserve_precision():
    snapshot = MarketContext(
        as_of="2026-04-28", market_status="OPEN", rates_regime="Stable",
        yield_curve=[dict(tenor=t, rate=r, source="TEST", curve_date=d) for t, r, d in [
            ("2Y", "4.45", "2026-04-28"), ("10Y", "4.18001", "2026-04-28"), ("3M", 0, "2026-04-27")]],
        reference_rates=[dict(rate_type=t, value=0, source="TEST", rate_date=d)
                         for t, d in [("SOFR", "2026-04-27"), ("EFFR", "2026-04-28")]])
    assert snapshot.reference_age("sofr") == timedelta(days=1)
    assert snapshot.reference_age("EFFR") == timedelta(0)
    assert snapshot.spread_bps("10Y", "3M") is None
    with localcontext() as context:
        context.prec = 3
        assert snapshot.spread_bps("10y", "2y") == Decimal("-26.999")
