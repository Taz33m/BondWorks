#!/usr/bin/env python3
from __future__ import annotations

import csv
import json
import os
import urllib.request
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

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
    date.fromisoformat(day)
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
    return {"rate_date": day, "rate_type": kind.strip(), "value": value, "volume": volume, "source": "NYFED"}


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    url = os.getenv("NYFED_REFERENCE_RATES_URL")
    if not url:
        raise SystemExit("Set NYFED_REFERENCE_RATES_URL to the desired public NY Fed Markets Data API JSON endpoint")
    with urllib.request.urlopen(url, timeout=30) as response:
        payload = json.load(response)
    (RAW / "reference_rates_latest.json").write_text(json.dumps(payload, indent=2))
    rows = [parse_rate(row) for row in payload.get("refRates", payload.get("data", []))]
    if not rows:
        raise SystemExit("NY Fed response did not contain recognizable reference-rate rows")
    CURATED.parent.mkdir(parents=True, exist_ok=True)
    with CURATED.open("w", newline="") as f:
        writer = csv.DictWriter(f, lineterminator="\n", fieldnames=["rate_date", "rate_type", "value", "volume", "source"])
        writer.writeheader()
        writer.writerows(rows)
    print(f"wrote {CURATED}")


if __name__ == "__main__":
    main()
