import io
import urllib.request
import json
from decimal import Decimal

import pytest

from scripts import (
    generate_agent_fixtures as fixtures,
    generate_dealer_axes,
    generate_dealer_stats,
    ingest_reference_rates as rates,
    ingest_treasury_curve as curve,
    validate_data,
)


@pytest.mark.parametrize("generator", [generate_dealer_axes, generate_dealer_stats])
def test_offline_generators_reproduce_checked_in_data(generator, tmp_path, monkeypatch):
    original = generator.OUT.read_bytes()
    monkeypatch.setattr(generator, "OUT", tmp_path / generator.OUT.name)
    generator.main()
    assert generator.OUT.read_bytes() == original


def test_rate_import_preserves_zeroes_and_converts_billions_to_dollars():
    zero = rates.parse_rate({"effectiveDate": "2026-04-27", "type": "SOFR", "percentRate": 0,
                             "volumeInBillions": 0, "value": 1, "volume": 2})
    assert zero["value"] == zero["volume"] == 0
    typical = rates.parse_rate({"effectiveDate": "2026-04-27", "type": "SOFR", "percentRate": "3.66",
                                "volumeInBillions": 3058})
    assert typical["volume"] == 3_058_000_000_000
    assert typical["value"] == Decimal("3.66")
    assert rates.parse_rate({"date": "2026-04-27", "rateType": "EFFR", "rate": -0.1})["volume"] is None


@pytest.mark.parametrize(("module", "payload"), [
    (rates, {"refRates": [{"date": "2026-04-27", "type": "SOFR", "rate": 0}, {"type": "SOFR"}]}),
    (rates, {"data": [{"date": "2026-04-27", "type": "SOFR", "rate": "NaN"}]}),
    (curve, {"data": [{"record_date": "2026-04-27", "bc_1month": "Inf"}]}),
])
def test_invalid_import_preserves_curated_file(module, payload, tmp_path, monkeypatch):
    monkeypatch.setattr(module, "RAW", tmp_path / "raw")
    monkeypatch.setattr(module, "CURATED", tmp_path / "rates.csv")
    monkeypatch.setenv("NYFED_REFERENCE_RATES_URL", "https://example.invalid/rates")
    monkeypatch.setattr(urllib.request, "urlopen", lambda *args, **kwargs: io.BytesIO(json.dumps(payload).encode()))
    module.CURATED.write_text("previous version")
    with pytest.raises(ValueError):
        module.main()
    assert module.CURATED.read_text() == "previous version"


def test_empty_and_nonfinite_curated_data_is_rejected(tmp_path, monkeypatch):
    monkeypatch.setattr(validate_data, "CURATED", tmp_path)
    path = tmp_path / "yield_curve_points.csv"
    path.write_text("curve_date,tenor,rate,source\n")
    with pytest.raises(AssertionError, match="no records"):
        validate_data.validate_market_context()
    path.write_text(path.read_text() + "2026-04-27,3M,inf,SAMPLE\n")
    with pytest.raises(AssertionError, match="non-finite"):
        validate_data.validate_market_context()


def test_fixture_validation_rejects_empty_and_malformed_explanations():
    valid = fixtures.fallback()
    fixtures.validate(valid)
    for bad in [[], [dict(valid[0], inventory_fit_score=1.1)], [dict(valid[0], description=" ")]]:
        with pytest.raises(ValueError):
            fixtures.validate(bad)


@pytest.fixture
def curated(tmp_path, monkeypatch):
    from shutil import copytree
    copytree(validate_data.CURATED, tmp_path / "curated")
    monkeypatch.setattr(validate_data, "CURATED", tmp_path / "curated")
    return validate_data.CURATED


@pytest.mark.parametrize("file,column,bad,reason", [
    ("market_prints", "side", "MAYBE", "side"),
    ("market_prints", "printed_at", "2026-04-28T10:00:00", "UTC offset"),
    ("market_prints", "yield", "-Infinity", "non-finite"),
    ("dealer_axes", "valid_to", "2026-04-28T11:00:00+02:00", "validity interval"),
    ("dealer_statistics_snapshot", "snapshot_date", "2026-02-30", "day"),
    ("dealer_statistics_snapshot", "size_capacity", "1.000000000000000001", "out of range"),
    ("reference_rates", "source", "  ", "empty source"),
    ("instruments", "face_value", "0", "face value"),
    ("instruments", "coupon", "four", "invalid number"),
])
def test_fixture_errors_identify_file_and_row(curated, file, column, bad, reason):
    import csv
    path = curated / (file + ".csv")
    with path.open() as f:
        rows = list(csv.DictReader(f))
    rows[0][column] = bad
    with path.open("w") as f:
        writer = csv.DictWriter(f, fieldnames=rows[0].keys())
        writer.writeheader()
        writer.writerows(rows)
    with pytest.raises(AssertionError, match=f"{file}.csv row 2: .*{reason}"):
        validate_data.main()


@pytest.mark.parametrize("file", ["instruments", "dealer_axes", "dealer_statistics_snapshot",
                                  "yield_curve_points", "reference_rates"])
def test_duplicate_fixture_keys_rejected(curated, file):
    path = curated / (file + ".csv")
    lines = path.read_text().splitlines()
    path.write_text("\n".join(lines + [lines[1]]) + "\n")
    with pytest.raises(AssertionError, match="duplicate key .* from row 2"):
        validate_data.main()


@pytest.mark.parametrize("header,error", [("rate,rate", "duplicate column"), ("tenor", "missing columns")])
def test_invalid_headers(curated, header, error):
    (curated / "yield_curve_points.csv").write_text(header + "\n")
    with pytest.raises(AssertionError, match=error):
        validate_data.main()


@pytest.mark.parametrize("module,data,expected", [
    (curve, b'{"data":[{"record_date":"2025-11-01","1mo":1},{"record_date":"2025-11-02","2yr":0,"1mo":-0.1234567890123456789}]}',
     "2025-11-02,1M,-0.1234567890123456789,UST_TREASURY\n2025-11-02,2Y,0,UST_TREASURY\n"),
    (rates, b'{"refRates":[{"date":"2025-11-02","type":"SOFR","rate":0},{"date":"2025-11-01","type":"EFFR","rate":2}]}',
     "2025-11-01,EFFR,2,,NYFED\n2025-11-02,SOFR,0,,NYFED\n"),
])
def test_offline_import_preserves_input_bytes_and_decimal_values(tmp_path, monkeypatch, module, data, expected):
    monkeypatch.delenv("NYFED_REFERENCE_RATES_URL", raising=False)
    monkeypatch.setattr(module, "RAW", tmp_path / "raw")
    monkeypatch.setattr(module, "CURATED", tmp_path / "curated" / "points.csv")
    path = tmp_path / "response.json"
    path.write_bytes(data)
    module.main(path)
    saved, = module.RAW.iterdir()
    assert saved.read_bytes() == data
    assert module.CURATED.read_text().split("\n", 1)[1] == expected
    module.main(saved)
    assert saved.read_bytes() == data


@pytest.mark.parametrize("module,row", [
    (curve, {"record_date": "2026-01-01", "1mo": 1}),
    (rates, {"date": "2026-01-01", "type": "EFFR", "rate": 1}),
])
def test_ambiguous_dates_and_failed_writes_leave_previous_files_intact(module, row, tmp_path, monkeypatch):
    from scripts import market_files
    monkeypatch.setattr(module, "RAW", tmp_path / "raw")
    monkeypatch.setattr(module, "CURATED", tmp_path / "points.csv")
    path = tmp_path / "response.json"
    path.write_text(json.dumps({"data": [row]}))
    module.main(path)
    snapshot = {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file() and p != path}
    path.write_text(json.dumps({"data": [row, row]}))
    with pytest.raises(ValueError, match="Duplicate"):
        module.main(path)
    path.write_text(json.dumps({"data": [row]}, indent=2))

    def no_space(fd):
        raise OSError("disk full")

    monkeypatch.setattr(market_files.os, "fsync", no_space)
    with pytest.raises(OSError, match="disk full"):
        module.main(path)
    assert {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file() and p != path} == snapshot
