"""Shared I/O for the two market-context importers."""
from __future__ import annotations

import csv
import io
import json
import os
import urllib.request
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path
from tempfile import NamedTemporaryFile


def read_input(path: Path | None, url: str) -> bytes:
    if path is not None:
        return path.read_bytes()
    with urllib.request.urlopen(url, timeout=30) as response:
        return response.read()


def json_records(raw: bytes, *fields: str) -> list[dict]:
    payload = json.loads(raw, parse_float=Decimal)
    if not isinstance(payload, dict):
        raise ValueError("Expected a JSON object")
    records = next((payload[key] for key in fields if key in payload), None)
    if not isinstance(records, list) or not records or not all(isinstance(r, dict) for r in records):
        raise ValueError(f"Expected a nonempty array of records in {' or '.join(fields)}")
    return records


@contextmanager
def staged(destination: Path, content: bytes):
    destination.parent.mkdir(parents=True, exist_ok=True)
    temp = NamedTemporaryFile(dir=destination.parent, prefix=f".{destination.name}.", delete=False)
    path = Path(temp.name)
    try:
        with temp:
            temp.write(content)
            temp.flush()
            os.fsync(temp.fileno())
        yield path
    finally:
        path.unlink(missing_ok=True)


def publish(raw_path: Path, raw: bytes, curated: Path, rows: list[dict], columns: tuple[str, ...]):
    """Finish serialization before either file is replaced. Publish the CSV last."""
    buffer = io.StringIO(newline="")
    writer = csv.DictWriter(buffer, lineterminator="\n", fieldnames=columns)
    writer.writeheader()
    writer.writerows(rows)
    with staged(curated, buffer.getvalue().encode("utf-8")) as csv_file, staged(raw_path, raw) as snapshot:
        os.replace(snapshot, raw_path)
        os.replace(csv_file, curated)
    print(f"wrote {len(rows)} rows to {curated}")
