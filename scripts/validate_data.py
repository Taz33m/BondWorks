#!/usr/bin/env python3
from __future__ import annotations

import csv
import math
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CURATED = ROOT / "data" / "curated"

DEALERS = {"CITI", "JPM", "GS", "MS", "BOFA", "BARC", "DB"}
STANCES = {"WANTS_TO_SELL", "NEUTRAL", "WANTS_TO_BUY", "LOW_BALANCE_SHEET", "LOW_BALANCE"}


def rows(name: str):
    with (CURATED / name).open(newline="") as f:
        reader = csv.DictReader(f)
        count = 0
        for row in reader:
            require(None not in row and None not in row.values(), f"{name} row {reader.line_num} has the wrong width")
            count += 1
            yield row
        require(count > 0, f"{name} has no records")


def require(condition: bool, message: str):
    if not condition:
        raise AssertionError(message)


def finite(raw: str):
    value = float(raw)
    require(math.isfinite(value), f"non-finite value: {raw}")
    return value


def validate_market_context():
    for row in rows("yield_curve_points.csv"):
        date.fromisoformat(row["curve_date"])
        require(bool(row["tenor"].strip()), "empty tenor")
        finite(row["rate"])
    for row in rows("reference_rates.csv"):
        date.fromisoformat(row["rate_date"])
        require(bool(row["rate_type"].strip()), "empty rate type")
        finite(row["value"])
        if row["volume"]:
            require(finite(row["volume"]) >= 0, "negative volume")


def validate_axes():
    instruments = {row["bond_code"] for row in rows("instruments.csv")}
    for row in rows("dealer_axes.csv"):
        require(row["dealer"] in DEALERS, f"unknown dealer {row['dealer']}")
        require(row["bond_code"] in instruments, f"unknown bond {row['bond_code']}")
        require(row["stance"] in STANCES, f"invalid stance {row['stance']}")
        fit = finite(row["inventory_fit_score"])
        adj = finite(row["inventory_adjustment_bps"])
        require(0 <= fit <= 1, f"inventory fit out of range: {fit}")
        require(-3 <= adj <= 3, f"inventory adjustment out of range: {adj}")
        require(len(row["description"]) <= 280, "description too long")


def validate_dealer_stats():
    for row in rows("dealer_statistics_snapshot.csv"):
        require(row["dealer"] in DEALERS, f"unknown dealer {row['dealer']}")
        require(finite(row["avg_spread_bps"]) >= 0, "negative spread")
        require(finite(row["avg_latency_ms"]) >= 0, "negative latency")
        for key in ["historical_price_quality", "response_rate", "latency_score", "sector_win_rate", "size_capacity", "quote_reliability"]:
            value = finite(row[key])
            require(0 <= value <= 1, f"{key} out of range: {value}")


def validate_market_prints():
    instruments = {row["bond_code"] for row in rows("instruments.csv")}
    for row in rows("market_prints.csv"):
        require(row["bond_code"] in instruments, f"unknown print bond {row['bond_code']}")
        require(finite(row["price"]) > 0, "price must be positive")
        require(finite(row["quantity"]) > 0, "quantity must be positive")


def main():
    validate_market_context()
    validate_axes()
    validate_dealer_stats()
    validate_market_prints()
    print("data validation passed")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"data validation failed: {exc}", file=sys.stderr)
        raise
