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
