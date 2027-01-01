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
        if path.endswith("/quotes"):
            return [make_quote("low", 100), make_quote("high", 101)]
        if path.endswith("/execute"):
            calls.append((kwargs["json"]["quote_id"], kwargs["headers"]["Idempotency-Key"]))
            return dict(trade_id="trade", rfq_id="rfq", status="EXECUTED", execution_price=101)
        return dict(id="rfq", side="SELL", status="QUOTING", quantity=100)

    with Client() as sdk:
        monkeypatch.setattr(sdk, "_request", reply)
        sdk.execute_best_quote("rfq")
        assert calls[0][0] == "high"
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
