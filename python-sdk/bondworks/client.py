from __future__ import annotations

import json
import math
import time
from datetime import date, datetime
from decimal import Decimal
from typing import Iterable, Iterator
from uuid import UUID, uuid4

import httpx

from .exceptions import BondWorksApiError
from .models import (
    AuditEvent, Bond, Dealer, ExecutionReport, LiveBoard, MarketContext, MarketPrint,
    Quote, QuoteList, Recommendation, Replay, Rfq, RfqSummary, TapePreview, Trade, TradeSummary,
)


class Client:
    def __init__(self, api_key: str = "demo-bondworks-local-key", base_url: str = "http://localhost:8080"):
        self.base_url = base_url.rstrip("/")
        self._client = httpx.Client(
            base_url=self.base_url,
            headers={"X-API-Key": api_key, "Content-Type": "application/json"},
            timeout=15,
        )

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> Client:
        return self

    def __exit__(self, exc_type, exc, traceback) -> None:
        self.close()

    def list_bonds(self) -> list[Bond]:
        return [Bond.model_validate(row) for row in self._request("GET", "/api/bonds")]

    def market_context(self, as_of: date | None = None) -> MarketContext:
        """Get the latest available curve and individual rates through an effective date."""
        if as_of is not None and (not isinstance(as_of, date) or isinstance(as_of, datetime)):
            raise TypeError("as_of must be a date without a time")
        params = {"as_of": as_of.isoformat()} if as_of is not None else {}
        return MarketContext.model_validate(self._request("GET", "/api/market/context", params=params))

    def market_prints(self, bond_id: str) -> list[MarketPrint]:
        rows = self._request("GET", f"/api/bonds/{bond_id}/market-prints")
        return [MarketPrint.model_validate(row) for row in rows]

    def tape_preview(self, bond_id: str) -> TapePreview:
        return TapePreview.model_validate(self._request("GET", f"/api/bonds/{bond_id}/tape"))

    def list_dealers(self) -> list[Dealer]:
        return [Dealer.model_validate(row) for row in self._request("GET", "/api/dealers")]

    def recommendations(
        self, bond_id: str, *, side: str = "BUY", quantity: int | Decimal = 5_000_000
    ) -> list[Recommendation]:
        params = {"bond_id": bond_id, "side": side.upper(), "quantity": str(quantity)}
        rows = self._request("GET", "/api/rfqs/recommendations", params=params)
        return [Recommendation.model_validate(row) for row in rows]

    def cancel_rfq(self, rfq_id: str) -> Rfq:
        return Rfq.model_validate(self._request("POST", f"/api/rfqs/{rfq_id}/cancel"))

    def create_rfq(
        self,
        bond_id: str | None = None,
        bond_code: str | None = "UST-10Y-2036",
        side: str = "BUY",
        quantity: int | Decimal = 5_000_000,
        dealers: Iterable[str] = ("CITI", "JPM", "GS", "MS", "BOFA"),
        time_in_force_seconds: int = 30,
        settlement_date: str | None = None,
    ) -> Rfq:
        payload = {
            "side": side,
            "quantity": str(quantity) if isinstance(quantity, Decimal) else quantity,
            "dealer_codes": list(dealers),
            "time_in_force_seconds": time_in_force_seconds,
        }
        if bond_id:
            payload["bond_id"] = bond_id
        elif bond_code:
            payload["bond_code"] = bond_code
        if settlement_date:
            payload["settlement_date"] = settlement_date
        return Rfq.model_validate(self._request("POST", "/api/rfqs", json=payload))

    def get_rfq(self, rfq_id: str) -> Rfq:
        return Rfq.model_validate(self._request("GET", f"/api/rfqs/{rfq_id}"))

    def get_quotes(self, rfq_id: str) -> QuoteList:
        return QuoteList(Quote.model_validate(row) for row in self._request("GET", f"/api/rfqs/{rfq_id}/quotes"))

    def get_board(self, rfq_id: str, *, timeout: float = 15.0) -> LiveBoard:
        start = time.monotonic()
        data = self._request("GET", f"/api/rfqs/{rfq_id}/board", timeout=timeout)
        sampled_at = (start + time.monotonic()) / 2
        board = LiveBoard.model_validate(data)
        for quote in board.quotes:
            quote.use_server_time(board.as_of, sampled_at)
        return board

    def wait_for_quotes(self, rfq_id: str, timeout: float = 5.0, min_quotes: int = 1) -> QuoteList:
        """Return the latest board at the threshold, deadline or RFQ close, including inactive quotes."""
        if not math.isfinite(timeout) or timeout < 0 or type(min_quotes) is not int or min_quotes < 1:
            raise ValueError("timeout must be finite and nonnegative and min_quotes must be a positive integer")
        deadline = time.monotonic() + timeout
        last = QuoteList()
        while (remaining := deadline - time.monotonic()) > 0:
            try:
                board = self.get_board(rfq_id, timeout=min(remaining, 15.0))
            except httpx.TimeoutException:
                if time.monotonic() >= deadline:
                    return last
                raise
            last = QuoteList(board.quotes)
            if not board.is_open or sum(quote.is_active for quote in last) >= min_quotes:
                return last
            time.sleep(max(0, min(0.25, deadline - time.monotonic())))
        return last

    def execute_quote(
        self,
        rfq_id: str,
        quote_id: str,
        reason_code: str | None = None,
        reason_text: str | None = None,
        *,
        idempotency_key: str | None = None,
        expected_best_quote_id: str | None = None,
    ) -> Trade:
        payload = {"quote_id": quote_id}
        if expected_best_quote_id is not None:
            payload["expected_best_quote_id"] = expected_best_quote_id
        if reason_code:
            payload["reason_code"] = reason_code
            payload["reason_text"] = reason_text or ""
        headers = {"Idempotency-Key": idempotency_key if idempotency_key is not None else str(uuid4())}
        return Trade.model_validate(self._request("POST", f"/api/rfqs/{rfq_id}/execute", json=payload, headers=headers))

    def execute_best_quote(
        self, rfq_id: str, rfq_side: str | None = None, *, idempotency_key: str | None = None
    ) -> Trade:
        board = self.get_board(rfq_id)
        if rfq_side is not None and rfq_side.upper() != board.side:
            raise ValueError("Requested side does not match the RFQ")
        quote = board.best_quote()
        return self.execute_quote(
            rfq_id, quote.id, idempotency_key=idempotency_key, expected_best_quote_id=quote.id
        )

    def download_execution_evidence(self, trade_id: str) -> bytes:
        """Return the original export bytes, preserving decimal scale and timestamp precision."""
        return self._response("GET", f"/api/trades/{trade_id}/evidence").content

    def get_execution_evidence(self, trade_id: str) -> dict:
        return json.loads(self.download_execution_evidence(trade_id), parse_float=Decimal)

    def get_execution_report(self, trade_id: str) -> ExecutionReport:
        return ExecutionReport.model_validate(self._request("GET", f"/api/trades/{trade_id}/analytics"))

    def get_replay(self, rfq_id: str) -> Replay:
        return Replay.model_validate(self._request("GET", f"/api/event-replay/rfqs/{rfq_id}"))

    def iter_rfqs(self, *, search: str = "", page_size: int = 20) -> Iterator[RfqSummary]:
        """Search all requests in descending creation order, fetching pages on demand."""
        for item in self._history("rfqs", "created_at", search, page_size):
            yield RfqSummary.model_validate(item)

    def iter_trades(self, *, search: str = "", page_size: int = 50) -> Iterator[TradeSummary]:
        """Search executed trades in descending execution order."""
        for item in self._history("trades", "executed_at", search, page_size):
            yield TradeSummary.model_validate(item)

    def _history(self, resource: str, timestamp: str, search: str, page_size: int) -> Iterator[dict]:
        if type(page_size) is not int or not 1 <= page_size <= 100:
            raise ValueError("page_size must be an integer between 1 and 100")
        params = {"search": search, "limit": page_size}
        previous = None
        while True:
            page = self._request("GET", f"/api/{resource}/page", params=dict(params))
            items, cursor = page["items"], page["next_before"]
            if cursor is not None and (not items or items[-1]["id"] != cursor):
                raise ValueError("History cursor did not match the last record")
            for item in items:
                instant = datetime.fromisoformat(item[timestamp].replace("Z", "+00:00"))
                key = (instant, UUID(item["id"]))
                if previous is not None and key >= previous:
                    raise ValueError("History is out of order or contains duplicates")
                previous = key
                yield item
            if cursor is None:
                return
            params["before"] = cursor

    def iter_audit_events(
        self, *, search: str = "", event_type: str = "ALL_EVENTS", page_size: int = 100
    ) -> Iterator[AuditEvent]:
        """Read matching events newest first. Stop iterating to avoid requesting more pages."""
        if type(page_size) is not int or not 1 <= page_size <= 300:
            raise ValueError("page_size must be an integer between 1 and 300")
        before = None
        while True:
            params = {"search": search, "event_type": event_type, "limit": page_size}
            if before is not None:
                params["before"] = str(before)
            page = self._request("GET", "/api/audit-events/page", params=params)
            last = before
            for row in page["events"]:
                event = AuditEvent.model_validate(row)
                if last is not None and event.event_order >= last:
                    raise ValueError("Audit events are out of order")
                last = event.event_order
                yield event
            cursor = page["next_before"]
            if cursor is None:
                return
            if last == before or str(last) != cursor:
                raise ValueError("Audit cursor did not match the last event")
            before = last

    def _response(self, method: str, path: str, **kwargs) -> httpx.Response:
        response = self._client.request(method, path, **kwargs)
        if response.is_error:
            try:
                body = response.json()
            except ValueError:
                body = {"message": response.text}
            if not isinstance(body, dict):
                body = {"message": response.text}
            raise BondWorksApiError(response.status_code, body.get("code"), body.get("message", "Request failed"))
        return response

    def _request(self, method: str, path: str, **kwargs):
        return json.loads(self._response(method, path, **kwargs).content, parse_float=Decimal)
