from datetime import datetime, timedelta, timezone
from decimal import Decimal

import httpx
import pytest

from bondworks import Client
from bondworks.exceptions import BondWorksApiError
from bondworks.models import Quote, QuoteList


def make_quote(identifier, price, expires_at=None):
    return Quote(id=identifier, rfq_id="rfq", dealer="GS", side="BID", status="ACTIVE",
                 quantity=100, price=price, expires_at=expires_at)


def test_best_price_excludes_expired_quotes_and_rejects_unknown_sides():
    past = datetime.now(timezone.utc) - timedelta(seconds=1)
    quotes = QuoteList([make_quote("old", 102, past), make_quote("new", 101), make_quote("low", 100)])
    assert quotes.best_by_price("sell").id == "new"
    assert quotes.best_by_price("buy").id == "low"
    with pytest.raises(ValueError, match="side"):
        quotes.best_by_price("unknown")


def test_sell_direction_and_explicit_retry_key(monkeypatch):
    calls = []
    def reply(method, path, **kwargs):
        if path.endswith("/board"):
            return dict(id="rfq", side="SELL", status="QUOTING", quantity=100,
                        as_of=datetime.now(timezone.utc), quotes=[make_quote("low", 100), make_quote("high", 101)])
        if path.endswith("/execute"):
            calls.append((kwargs["json"]["quote_id"], kwargs["headers"]["Idempotency-Key"]))
            return dict(trade_id="trade", rfq_id="rfq", status="EXECUTED", execution_price=101)
        return dict(id="rfq", side="SELL", status="QUOTING", quantity=100)

    with Client() as sdk:
        monkeypatch.setattr(sdk, "_request", reply)
        with pytest.raises(ValueError, match="side"):
            sdk.execute_best_quote("rfq", "BUY")
        sdk.execute_best_quote("rfq", idempotency_key="my-fill")
        assert calls == [("high", "my-fill")]
        sdk.execute_quote("rfq", "high", idempotency_key="same-key")
        assert calls[1] == ("high", "same-key")
    assert sdk._client.is_closed


def test_decimal_precision_and_unstructured_api_errors(monkeypatch):
    responses = iter([
        httpx.Response(200, content=b'{"id":"r","quantity":123456789012345678.99,"status":"OPEN","side":"BUY"}'),
        httpx.Response(502, json=["unavailable"]),
    ])
    with Client() as sdk:
        monkeypatch.setattr(sdk._client, "request", lambda *args, **kwargs: next(responses))
        assert sdk.get_rfq("r").quantity == Decimal("123456789012345678.99")
        with pytest.raises(BondWorksApiError) as exc:
            sdk.get_rfq("r")
        assert exc.value.status_code == 502


def test_decimal_quantity_is_sent_without_a_float_conversion(monkeypatch):
    def reply(method, path, **kwargs):
        assert kwargs["json"]["quantity"] == "123456789012345678.99"
        return dict(id="rfq", side="BUY", status="OPEN", quantity=kwargs["json"]["quantity"])

    with Client() as sdk:
        monkeypatch.setattr(sdk, "_request", reply)
        amount = Decimal("123456789012345678.99")
        assert sdk.create_rfq(quantity=amount).quantity == amount


@pytest.mark.parametrize("status", ["CANCELLED", "EXECUTED", "EXPIRED"])
def test_closed_board_stops_polling_and_prevents_execution(monkeypatch, status):
    def closed(method, path, **kwargs):
        assert method == "GET" and path.endswith("/board")
        return dict(id="rfq", status=status, side="BUY", quantity=100, as_of=datetime.now(timezone.utc), quotes=[])

    with Client() as sdk:
        monkeypatch.setattr(sdk, "_request", closed)
        monkeypatch.setattr("bondworks.client.time.sleep", lambda _: pytest.fail("waited on a closed RFQ"))
        assert sdk.wait_for_quotes("rfq") == []
        with pytest.raises(ValueError, match=status):
            sdk.execute_best_quote("rfq")


def test_board_uses_monotonic_elapsed_time_despite_wall_clock_skew(monkeypatch):
    now = datetime(2001, 1, 1, tzinfo=timezone.utc)
    times = iter([100.0, 100.2, 100.5, 101.2])
    data = dict(id="rfq", status="QUOTING", side="SELL", quantity=100, as_of=now,
                quotes=[make_quote("live", 100, now + timedelta(seconds=1))])
    with Client() as sdk:
        monkeypatch.setattr(sdk, "_request", lambda *args, **kwargs: data)
        monkeypatch.setattr("bondworks.client.time.monotonic", lambda: next(times))
        board = sdk.get_board("rfq")
        assert board.best_quote().id == "live"
        with pytest.raises(ValueError, match="No active quotes"):
            board.best_quote()


def test_polling_budget_covers_http_waits_and_preserves_partial_board(monkeypatch):
    clock = [1.0]
    budgets = []

    def reply(method, path, timeout):
        budgets.append(timeout)
        if len(budgets) == 2:
            clock[0] += timeout
            raise httpx.ReadTimeout("slow poll")
        return dict(id="rfq", status="QUOTING", side="SELL", quantity=100,
                    as_of=datetime.now(timezone.utc), quotes=[make_quote("one", 100)])

    with Client() as sdk:
        monkeypatch.setattr(sdk, "_request", reply)
        monkeypatch.setattr("bondworks.client.time.monotonic", lambda: clock[0])
        monkeypatch.setattr("bondworks.client.time.sleep", lambda seconds: clock.__setitem__(0, clock[0] + seconds))
        assert sdk.wait_for_quotes("rfq", timeout=0) == []
        assert sdk.wait_for_quotes("rfq", timeout=0.5, min_quotes=2)[0].id == "one"
        assert budgets == [0.5, 0.25]
        for timeout in (float("nan"), float("inf"), -1):
            with pytest.raises(ValueError):
                sdk.wait_for_quotes("rfq", timeout=timeout)


def test_evidence_download_preserves_exact_json_and_handles_unavailable_reports(monkeypatch):
    raw = b'{ "price": 101.203800, "executed_at": "2027-01-01T12:00:00.123456Z" }'
    responses = iter([
        httpx.Response(200, content=raw), httpx.Response(200, content=raw),
        httpx.Response(404, json={"code": "SNAPSHOT_UNAVAILABLE", "message": "Historical trade"}),
    ])
    with Client() as sdk:
        monkeypatch.setattr(sdk._client, "request", lambda *args, **kwargs: next(responses))
        assert sdk.download_execution_evidence("trade") == raw
        assert str(sdk.get_execution_evidence("trade")["price"]) == "101.203800"
        with pytest.raises(BondWorksApiError) as exc:
            sdk.download_execution_evidence("old")
        assert exc.value.status_code == 404
