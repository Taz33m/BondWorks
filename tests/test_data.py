import io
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
    monkeypatch.setattr(module.urllib.request, "urlopen", lambda *args, **kwargs: io.StringIO(json.dumps(payload)))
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
