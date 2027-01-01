from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

from pydantic import AwareDatetime, BaseModel


class Quote(BaseModel):
    id: str
    rfq_id: str
    dealer: str
    side: str
    price: Decimal
    yield_value: Decimal | None = None
    spread_bps: Decimal | None = None
    quantity: Decimal
    status: str
    latency_ms: int | None = None
    expires_at: AwareDatetime | None = None

    @property
    def is_active(self) -> bool:
        return self.status == "ACTIVE" and (
            self.expires_at is None or self.expires_at > datetime.now(timezone.utc)
        )


class QuoteList(list[Quote]):
    def best_by_price(self, rfq_side: str = "BUY") -> Quote:
        side = rfq_side.upper()
        if side not in {"BUY", "SELL"}:
            raise ValueError("RFQ side must be BUY or SELL")
        active = [quote for quote in self if quote.is_active]
        if not active:
            raise ValueError("No active quotes available")
        return min(active, key=lambda q: q.price) if side == "BUY" else max(active, key=lambda q: q.price)


class Rfq(BaseModel):
    id: str
    side: str
    quantity: Decimal
    status: str
    bond_code: str | None = None
    expires_at: str | None = None


class Trade(BaseModel):
    trade_id: str
    rfq_id: str
    status: str
    execution_price: Decimal
    dealer: str | None = None
    selected_quote_rank: int | None = None
    analytics: dict[str, Any] | None = None


class ExecutionReport(BaseModel):
    trade_id: str
    selected_quote_rank: int | None = None
    slippage_bps: Decimal | None = None
    spread_paid_bps: Decimal | None = None
    cover_price: Decimal | None = None
    cover_distance_bps: Decimal | None = None
    tape_vwap: Decimal | None = None
    tape_window: str | None = None
    tape_print_count: int | None = None
    tape_quantity: Decimal | None = None
    recent_print_price: Decimal | None = None
    last_print_at: AwareDatetime | None = None
    execution_vs_tape_bps: Decimal | None = None
    missed_savings_usd: Decimal | None = None
