from __future__ import annotations

import json
import time
from decimal import Decimal
from typing import Iterable
from uuid import uuid4

import httpx

from .exceptions import BondWorksApiError
from .models import ExecutionReport, Quote, QuoteList, Rfq, Trade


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

    def wait_for_quotes(self, rfq_id: str, timeout: float = 5.0, min_quotes: int = 1) -> QuoteList:
        if timeout < 0 or min_quotes < 1:
            raise ValueError("timeout must be nonnegative and min_quotes must be positive")
        deadline = time.monotonic() + timeout
        last = QuoteList()
        while time.monotonic() < deadline:
            last = self.get_quotes(rfq_id)
            if sum(quote.is_active for quote in last) >= min_quotes:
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

    def execute_best_quote(self, rfq_id: str, rfq_side: str | None = None) -> Trade:
        side = self.get_rfq(rfq_id).side if rfq_side is None else rfq_side
        quote = self.get_quotes(rfq_id).best_by_price(side)
        return self.execute_quote(rfq_id, quote.id, expected_best_quote_id=quote.id)

    def get_execution_evidence(self, trade_id: str) -> dict:
        return self._request("GET", f"/api/trades/{trade_id}/evidence")

    def get_execution_report(self, trade_id: str) -> ExecutionReport:
        return ExecutionReport.model_validate(self._request("GET", f"/api/trades/{trade_id}/analytics"))

    def _request(self, method: str, path: str, **kwargs):
        response = self._client.request(method, path, **kwargs)
        if response.is_error:
            try:
                body = response.json()
            except ValueError:
                body = {"message": response.text}
            if not isinstance(body, dict):
                body = {"message": response.text}
            raise BondWorksApiError(response.status_code, body.get("code"), body.get("message", "Request failed"))
        return json.loads(response.content, parse_float=Decimal)
