from __future__ import annotations

import time
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP, localcontext
from typing import Any, Literal

from pydantic import AwareDatetime, BaseModel, PrivateAttr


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
    observed_latency_ms: int | None = None
    received_at: AwareDatetime | None = None
    expires_at: AwareDatetime | None = None

    _clock: tuple[datetime, float] | None = PrivateAttr(default=None)

    def use_server_time(self, as_of: datetime, sampled_at: float) -> None:
        self._clock = (as_of, sampled_at)

    @property
    def is_active(self) -> bool:
        if self._clock:
            as_of, sampled_at = self._clock
            now = as_of + timedelta(seconds=max(0.0, time.monotonic() - sampled_at))
        else:
            now = datetime.now(timezone.utc)
        return self.status == "ACTIVE" and (self.expires_at is None or self.expires_at > now)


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


class LiveBoard(Rfq):
    as_of: AwareDatetime
    quotes: list[Quote]
    trade_id: str | None = None

    @property
    def is_open(self) -> bool:
        return self.status in {"OPEN", "QUOTING"}

    def best_quote(self) -> Quote:
        if not self.is_open:
            raise ValueError(f"RFQ is {self.status}")
        return QuoteList(self.quotes).best_by_price(self.side)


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


class AuditEvent(BaseModel):
    id: str
    event_order: int
    event_type: str
    entity_id: str
    entity_type: str
    rfq_id: str | None
    actor: str
    payload: dict[str, Any] | None
    created_at: AwareDatetime


class ReplayEvent(BaseModel):
    sequence: int
    occurred_at: AwareDatetime
    phase: str
    event_type: str
    entity_type: str
    entity_id: str
    actor: str
    payload: dict[str, Any] | None
    summary: str


class Replay(BaseModel):
    rfq: Rfq
    events: list[ReplayEvent]
    phase_order: list[str]


class Bond(BaseModel):
    id: str
    code: str
    ticker: str
    issuer: str
    coupon: Decimal
    maturity_date: date
    sector: str
    rating: str | None
    currency: str
    face_value: Decimal
    mid_price: Decimal
    mid_yield: Decimal | None


class Dealer(BaseModel):
    id: str
    code: str
    name: str
    personality: str
    avg_latency_ms: int
    base_spread_bps: Decimal
    response_probability: Decimal
    size_capacity: Decimal
    aggressiveness: Decimal


class ScriptedResponse(BaseModel):
    responds: bool
    delay_ms: int | None = None
    spread_bps: Decimal | None = None
    ttl_seconds: int | None = None


class Recommendation(BaseModel):
    id: str
    code: str
    name: str
    score: int
    stance: str
    rationale: str
    scripted: bool
    script: ScriptedResponse | None = None
    inventory_fit: Decimal
    response_rate: Decimal
    capacity_weight: Decimal
    size_premium_bps: Decimal


class MarketPrint(BaseModel):
    id: str
    bond_id: str
    price: Decimal
    quantity: Decimal
    side: str
    source: str
    printed_at: AwareDatetime
    created_at: AwareDatetime


class TapePreview(BaseModel):
    bond_id: str
    as_of: AwareDatetime
    tape_window: Literal["LAST_30_MINUTES", "LAST_10_PRINTS", "NO_PRINTS"]
    tape_print_count: int
    tape_quantity: Decimal
    tape_vwap: Decimal | None
    recent_print_price: Decimal | None
    last_print_at: AwareDatetime | None
    tape_prints: list[MarketPrint]

    @property
    def age(self) -> timedelta | None:
        return None if self.last_print_at is None else self.as_of - self.last_print_at

    def cost_bps(self, side: str, price: Decimal) -> Decimal | None:
        """Estimate a quote's signed cost against this sample. Positive means more expensive."""
        direction = side.upper()
        if direction not in {"BUY", "SELL"}:
            raise ValueError("RFQ side must be BUY or SELL")
        if not price.is_finite() or price <= 0:
            raise ValueError("price must be positive and finite")
        if not self.tape_prints:
            return None
        # The six-decimal display VWAP loses precision. Use the same ten-decimal
        # intermediate price as the execution engine, independent of the caller's context.
        with localcontext() as context:
            context.prec = 50
            volume = sum(row.quantity for row in self.tape_prints)
            value = sum(row.price * row.quantity for row in self.tape_prints)
            vwap = (value / volume).quantize(Decimal("1e-10"), rounding=ROUND_HALF_UP)
            delta = price - vwap if direction == "BUY" else vwap - price
            return (delta * 10000 / vwap).quantize(Decimal("1e-6"), rounding=ROUND_HALF_UP)


class CurvePoint(BaseModel):
    curve_date: date
    tenor: str
    rate: Decimal
    source: str


class ReferenceRate(BaseModel):
    rate_date: date
    rate_type: str
    value: Decimal
    volume: Decimal | None = None
    source: str


class MarketContext(BaseModel):
    as_of: date
    yield_curve: list[CurvePoint]
    reference_rates: list[ReferenceRate]
    market_status: str
    rates_regime: str

    def spread_bps(self, longer: str, shorter: str) -> Decimal | None:
        """Long yield less short yield on a common observation date."""
        curve = {p.tenor: p for p in self.yield_curve}
        high, low = curve.get(longer.upper()), curve.get(shorter.upper())
        if high is None or low is None or high.curve_date != low.curve_date:
            return None
        with localcontext() as context:
            context.prec = 40
            return (high.rate - low.rate) * 100

    def reference_age(self, rate_type: str) -> timedelta | None:
        """Calendar age at the requested cutoff, independent of the curve date."""
        for rate in self.reference_rates:
            if rate.rate_type.upper() == rate_type.upper():
                return self.as_of - rate.rate_date
        return None


class RfqSummary(Rfq):
    ticker: str
    created_at: AwareDatetime
    best_price: Decimal | None = None


class TradeSummary(BaseModel):
    id: str
    rfq_id: str
    executed_at: AwareDatetime
    bond_code: str
    ticker: str
    dealer: str
    side: str
    quantity: Decimal
    execution_price: Decimal
    execution_yield: Decimal | None = None
    slippage_bps: Decimal | None = None
    selected_quote_rank: int | None = None
