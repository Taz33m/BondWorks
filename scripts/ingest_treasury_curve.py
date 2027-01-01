#!/usr/bin/env python3
from __future__ import annotations

import argparse
from decimal import Decimal, InvalidOperation
from datetime import date
from pathlib import Path

if __package__:
    from .market_files import json_records, publish, read_input
else:
    from market_files import json_records, publish, read_input

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw" / "treasury"
CURATED = ROOT / "data" / "curated" / "yield_curve_points.csv"

TENOR_FIELDS = {
    "1M": ["bc_1month", "1_mo", "1mo"],
    "2M": ["bc_2month", "2_mo", "2mo"],
    "3M": ["bc_3month", "3_mo", "3mo"],
    "4M": ["bc_4month", "4_mo", "4mo"],
    "6M": ["bc_6month", "6_mo", "6mo"],
    "1Y": ["bc_1year", "1_yr", "1yr"],
    "2Y": ["bc_2year", "2_yr", "2yr"],
    "3Y": ["bc_3year", "3_yr", "3yr"],
    "5Y": ["bc_5year", "5_yr", "5yr"],
    "7Y": ["bc_7year", "7_yr", "7yr"],
    "10Y": ["bc_10year", "10_yr", "10yr"],
    "20Y": ["bc_20year", "20_yr", "20yr"],
    "30Y": ["bc_30year", "30_yr", "30yr"],
}


def parse_curve(record):
    curve_date = date.fromisoformat(str(record.get("record_date"))).isoformat()
    points = []
    for tenor, candidates in TENOR_FIELDS.items():
        raw_value = next((record.get(key) for key in candidates if record.get(key) not in (None, "")), None)
        if raw_value is None:
            continue
        try:
            value = Decimal(str(raw_value))
        except InvalidOperation as exc:
            raise ValueError(f"Invalid rate for {tenor}") from exc
        if not value.is_finite():
            raise ValueError(f"Invalid rate for {tenor}")
        points.append({"curve_date": curve_date, "tenor": tenor, "rate": value, "source": "UST_TREASURY"})
    if not points:
        raise ValueError(f"No recognized tenor fields on {curve_date}")
    return points


def main(input_file: Path | None = None):
    url = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/daily_treasury_rates?sort=-record_date&page[size]=1"
    raw = read_input(input_file, url)
    curves = [parse_curve(row) for row in json_records(raw, "data")]
    if len({curve[0]["curve_date"] for curve in curves}) != len(curves):
        raise ValueError("Duplicate curve date")
    points = max(curves, key=lambda curve: curve[0]["curve_date"])
    publish(RAW / "daily_treasury_rates_latest.json", raw, CURATED, points,
            ("curve_date", "tenor", "rate", "source"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Import the most recent Treasury curve")
    parser.add_argument("--input", type=Path, help="Replay saved JSON offline")
    main(parser.parse_args().input)
