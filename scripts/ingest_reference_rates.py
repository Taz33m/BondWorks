#!/usr/bin/env python3
from __future__ import annotations

import argparse
import os
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

if __package__:
    from .market_files import json_records, publish, read_input
else:
    from market_files import json_records, publish, read_input

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw" / "nyfed"
CURATED = ROOT / "data" / "curated" / "reference_rates.csv"


def first_field(row, *names):
    return next((row[name] for name in names if row.get(name) not in (None, "")), None)


def parse_rate(row):
    day = first_field(row, "effectiveDate", "rate_date", "date")
    kind = first_field(row, "type", "rate_type", "rateType")
    if not isinstance(day, str) or not isinstance(kind, str) or not kind.strip():
        raise ValueError("Missing rate date or type")
    try:
        value = Decimal(str(first_field(row, "percentRate", "value", "rate")))
        raw_volume = first_field(row, "volumeInBillions", "volume")
        volume = Decimal(str(raw_volume)) if raw_volume is not None else None
    except InvalidOperation as exc:
        raise ValueError("Invalid reference rate or volume") from exc
    if not value.is_finite() or (volume is not None and (not volume.is_finite() or volume < 0)):
        raise ValueError("Invalid reference rate or volume")
    if row.get("volumeInBillions") not in (None, ""):
        volume *= 1_000_000_000
    return {"rate_date": date.fromisoformat(day).isoformat(), "rate_type": kind.strip(), "value": value, "volume": volume, "source": "NYFED"}


def main(input_file: Path | None = None):
    url = os.getenv("NYFED_REFERENCE_RATES_URL", "")
    if input_file is None and not url:
        raise SystemExit("Provide --input or set NYFED_REFERENCE_RATES_URL")
    raw = read_input(input_file, url)
    rows = [parse_rate(row) for row in json_records(raw, "refRates", "data")]
    rows.sort(key=lambda row: (row["rate_date"], row["rate_type"]))
    if len({(r["rate_date"], r["rate_type"]) for r in rows}) != len(rows):
        raise ValueError("Duplicate effective date and rate type")
    publish(RAW / "reference_rates_latest.json", raw, CURATED, rows,
            ("rate_date", "rate_type", "value", "volume", "source"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Import NY Fed reference rates")
    parser.add_argument("--input", type=Path, help="Replay saved JSON offline")
    main(parser.parse_args().input)
