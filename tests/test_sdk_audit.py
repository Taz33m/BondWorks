from decimal import Decimal

import pytest

from bondworks import Client


def event(order):
    return dict(id=str(order), event_order=str(order), event_type="TRADE_CREATED", entity_type="TRADE",
                entity_id="trade", actor="Trader", rfq_id="rfq", created_at="2026-01-01T12:00:00Z",
                payload={"price": Decimal("100.000001")})


def test_stream_fetches_pages_only_on_demand_and_preserves_filters(monkeypatch):
    calls = []
    start = 2**53 + 1

    def reply(method, path, params):
        assert (method, path) == ("GET", "/api/audit-events/page")
        calls.append(params)
        if "before" in params:
            return {"events": [event(start - 1)], "next_before": None}
        return {"events": [event(start)], "next_before": str(start)}

    with Client() as sdk:
        monkeypatch.setattr(sdk, "_request", reply)
        stream = sdk.iter_audit_events(search="rfq", event_type="TRADE_CREATED", page_size=1)
        assert not calls
        first = next(stream)
        assert first.event_order == start and first.payload["price"] == Decimal("100.000001")
        assert calls == [{"search": "rfq", "event_type": "TRADE_CREATED", "limit": 1}]
        assert [e.event_order for e in stream] == [start - 1]
        assert calls[1] == dict(calls[0], before=str(start))


@pytest.mark.parametrize("rows, cursor", [([], "1"), ([event(2)], "1"), ([event(2), event(2)], None)])
def test_stream_rejects_inconsistent_pages(monkeypatch, rows, cursor):
    with Client() as sdk:
        monkeypatch.setattr(sdk, "_request", lambda *args, **kwargs: {"events": rows, "next_before": cursor})
        with pytest.raises(ValueError, match="Audit"):
            list(sdk.iter_audit_events())
        with pytest.raises(ValueError, match="page_size"):
            list(sdk.iter_audit_events(page_size=0))


def test_replay_retains_sequence_and_actor(monkeypatch):
    def reply(method, path):
        assert (method, path) == ("GET", "/api/event-replay/rfqs/rfq")
        return dict(rfq=dict(id="rfq", side="BUY", status="EXECUTED", quantity=1000), phase_order=["EXECUTION"],
                    events=[dict(event(1), occurred_at="2026-01-01T12:00:00Z", phase="EXECUTION",
                                 summary="Trade created", sequence=1)])

    with Client() as sdk:
        monkeypatch.setattr(sdk, "_request", reply)
        step = sdk.get_replay("rfq").events[0]
        assert (step.sequence, step.actor, step.summary) == (1, "Trader", "Trade created")
