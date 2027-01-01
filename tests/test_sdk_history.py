from decimal import Decimal
from uuid import UUID

import pytest

from bondworks import Client


def row(index):
    return dict(id=str(UUID(int=index)), rfq_id=str(UUID(int=index+1)), side="BUY",
                executed_at="2026-01-01T01:00:00.123456+01:00", created_at="2026-01-01T00:00:00Z",
                quantity=5000000, execution_price="101.000001", best_price=None, status="EXECUTED",
                bond_code="UST-10Y-2036", ticker="UST", dealer="JPM")


@pytest.mark.parametrize("resource", ["rfqs", "trades"])
def test_lazily_pages_equal_timestamps_and_keeps_search(monkeypatch, resource):
    requests = []

    def fetch(method, path, params):
        assert (method, path) == ("GET", f"/api/{resource}/page")
        requests.append(params)
        if "before" not in params:
            return {"items": [row(3), row(2)], "next_before": row(2)["id"]}
        return {"items": [row(1)], "next_before": None}

    with Client() as client:
        monkeypatch.setattr(client, "_request", fetch)
        stream = getattr(client, "iter_" + resource)(search="UST", page_size=2)
        assert not requests
        first = next(stream)
        assert first.id == row(3)["id"] and len(requests) == 1
        if resource == "trades":
            assert first.execution_price == Decimal("101.000001")
        assert [r.id for r in stream] == [row(2)["id"], row(1)["id"]]
        assert requests == [{"search": "UST", "limit": 2},
                            {"search": "UST", "limit": 2, "before": row(2)["id"]}]


def test_rejects_bad_size_cursor_and_repeated_pages(monkeypatch):
    with Client() as client:
        for size in [0, True, 101]:
            with pytest.raises(ValueError, match="page_size"):
                next(client.iter_rfqs(page_size=size))
        monkeypatch.setattr(client, "_request", lambda *a, **k: {"items": [], "next_before": row(2)["id"]})
        with pytest.raises(ValueError, match="cursor"):
            next(client.iter_trades())
        monkeypatch.setattr(client, "_request", lambda *a, **k: {"items": [row(2)], "next_before": row(2)["id"]})
        with pytest.raises(ValueError, match="duplicates"):
            list(client.iter_rfqs())
