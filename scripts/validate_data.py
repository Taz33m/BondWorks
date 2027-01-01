#!/usr/bin/env python3
from __future__ import annotations

import csv
import sys
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CURATED = ROOT / "data" / "curated"

DEALERS = {"CITI", "JPM", "GS", "MS", "BOFA", "BARC", "DB"}
STANCES = {"WANTS_TO_SELL", "NEUTRAL", "WANTS_TO_BUY", "LOW_BALANCE_SHEET", "LOW_BALANCE"}
SCORES = ("historical_price_quality", "response_rate", "latency_score",
          "sector_win_rate", "size_capacity", "quote_reliability")


def require(condition: bool, message: str):
    if not condition:
        raise AssertionError(message)


def validate_file(name, columns, check, *, optional=(), key=()):
    required = set(columns) | {"source"}
    seen = {}
    with (CURATED / name).open(newline="", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f, strict=True)
        fields = reader.fieldnames or []
        require(len(fields) == len(set(fields)), f"{name} duplicate column")
        missing = (required | set(optional)) - set(fields)
        require(not missing, f"{name} missing columns: {', '.join(sorted(missing))}")
        count = 0
        try:
            for row in reader:
                require(None not in row and None not in row.values(), "wrong row width")
                for column in sorted(required):
                    require(bool(row[column].strip()), f"empty {column}")
                if key:
                    identity = tuple(row[k].strip() for k in key)
                    require(identity not in seen, f"duplicate key {identity} from row {seen.get(identity)}")
                    seen[identity] = reader.line_num
                check(row)
                count += 1
        except (ValueError, AssertionError, csv.Error) as exc:
            raise AssertionError(f"{name} row {reader.line_num}: {exc}") from exc
        require(count > 0, f"{name} has no records")


def finite(raw: str):
    try:
        value = Decimal(raw)
    except InvalidOperation as exc:
        raise ValueError(f"invalid number: {raw}") from exc
    require(value.is_finite(), f"non-finite value: {raw}")
    return value


def instant(raw: str):
    value = datetime.fromisoformat(raw[:-1] + "+00:00" if raw.endswith("Z") else raw)
    require(value.utcoffset() is not None, f"timestamp must include a UTC offset: {raw}")
    return value


def validate_instruments():
    instruments = set()

    def instrument(row):
        date.fromisoformat(row["maturity_date"])
        finite(row["coupon"])
        require(finite(row["face_value"]) > 0, "face value must be positive")
        instruments.add(row["bond_code"])

    validate_file("instruments.csv", ("bond_code", "display_name", "issuer", "ticker", "asset_class",
                  "sector", "coupon", "maturity_date", "currency", "face_value"), instrument,
                  optional=("figi", "rating", "benchmark_tenor"), key=("bond_code",))
    return instruments


def validate_market_context():
    def point(row):
        date.fromisoformat(row["curve_date"])
        finite(row["rate"])

    def rate(row):
        date.fromisoformat(row["rate_date"])
        finite(row["value"])
        if row["volume"]:
            require(finite(row["volume"]) >= 0, "negative volume")

    validate_file("yield_curve_points.csv", ("curve_date", "tenor", "rate"), point,
                  key=("curve_date", "tenor", "source"))
    validate_file("reference_rates.csv", ("rate_date", "rate_type", "value"), rate,
                  optional=("volume",), key=("rate_date", "rate_type", "source"))


def validate_axes(instruments):
    def axis(row):
        require(row["dealer"] in DEALERS, f"unknown dealer {row['dealer']}")
        require(row["bond_code"] in instruments, f"unknown bond {row['bond_code']}")
        require(row["stance"] in STANCES, f"invalid stance {row['stance']}")
        fit = finite(row["inventory_fit_score"])
        adj = finite(row["inventory_adjustment_bps"])
        require(0 <= fit <= 1, f"inventory fit out of range: {fit}")
        require(-3 <= adj <= 3, f"inventory adjustment out of range: {adj}")
        require(len(row["description"]) <= 280, "description too long")
        start = instant(row["valid_from"])
        if row["valid_to"]:
            require(instant(row["valid_to"]) > start, "invalid axis validity interval")

    validate_file("dealer_axes.csv", ("dealer", "bond_code", "stance", "inventory_fit_score",
                  "inventory_adjustment_bps", "description", "valid_from"), axis,
                  optional=("valid_to",), key=("dealer", "bond_code", "valid_from", "source"))


def validate_dealer_stats():
    def snapshot(row):
        date.fromisoformat(row["snapshot_date"])
        require(row["dealer"] in DEALERS, f"unknown dealer {row['dealer']}")
        require(finite(row["avg_spread_bps"]) >= 0, "negative spread")
        require(finite(row["avg_latency_ms"]) >= 0, "negative latency")
        for key in SCORES:
            value = finite(row[key])
            require(0 <= value <= 1, f"{key} out of range: {value}")

    validate_file("dealer_statistics_snapshot.csv", ("dealer", "asset_class", "sector", "avg_spread_bps",
                  "avg_latency_ms", "snapshot_date", *SCORES), snapshot,
                  key=("dealer", "asset_class", "sector", "snapshot_date", "source"))


def validate_market_prints(instruments):
    def trade(row):
        require(row["bond_code"] in instruments, f"unknown print bond {row['bond_code']}")
        require(finite(row["price"]) > 0, "price must be positive")
        require(finite(row["quantity"]) > 0, "quantity must be positive")
        require(row["side"] in {"BUY", "SELL"}, "unknown print side")
        if row["yield"]:
            finite(row["yield"])
        instant(row["printed_at"])

    validate_file("market_prints.csv", ("bond_code", "price", "quantity", "side", "printed_at"), trade,
                  optional=("yield", "venue_label"))


def main():
    instruments = validate_instruments()
    validate_market_context()
    validate_axes(instruments)
    validate_dealer_stats()
    validate_market_prints(instruments)
    print("data validation passed")


if __name__ == "__main__":
    try:
        main()
    except (AssertionError, OSError, csv.Error) as exc:
        sys.exit(f"data validation failed: {exc}")
