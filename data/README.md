# BondWorks Lite Data Strategy

BondWorks uses three layers of data:

1. **Real public market context**: Treasury curve, SOFR/EFFR/OBFR, optional FRED macro series.
2. **Real-ish transaction benchmarks**: TRACE-like market prints for tape VWAP and last-print analytics. V1 uses simulated prints. FINRA ingestion remains a placeholder.
3. **Simulated proprietary microstructure**: dealer RFQ quotes, axes, inventory fit, latency, hit rate, relationship quality, execution rationales.

Do not commit real API keys or restricted identifiers. Use safe identifiers:

- `bond_code`
- FIGI when allowed
- display name
- issuer
- fake CUSIP-like display IDs

Real CUSIPs are intentionally excluded from the public seed data.

## Directory Layout

```text
data/
  raw/
    treasury/
    nyfed/
    fred/
    finra/
    openfigi/
  curated/
  generated/
    scenarios/
    agent_fixtures/
    demo_rfqs/
```

## Local fixtures

Flyway migrations seed the application database. The CSV files in `data/curated` are separate examples with a smaller instrument and dealer set. Running the scripts does not update the workstation database.

Run `python3 scripts/validate_data.py` to check the examples offline. The two dealer generators reproduce the five-row snapshots. The reference-rate importer stores volumes in dollars and converts the `volumeInBillions` field when supplied. Missing volume stays blank.

## Source Rules

- Treasury Fiscal Data and Treasury rate datasets: public, no key expected.
- New York Fed reference-rate data: public, no key expected.
- FRED: requires `FRED_API_KEY`.
- OpenFIGI: no key required for low-volume use.
- FINRA fixed-income/TRACE APIs: credentials optional and deferred for v1.
- OpenRouter/LLM: optional, qualitative fixture generation only. The backend owns official numbers.

## Replay a market snapshot

From the repository root, point the importers at saved JSON to work offline.

```sh
python3 scripts/ingest_reference_rates.py --input /path/to/nyfed.json
python3 scripts/ingest_treasury_curve.py --input /path/to/treasury.json
python3 scripts/validate_data.py
```

Reference rates accept a `refRates` or `data` array and keep each distinct effective date and rate type. For Treasury JSON, supply a `data` array of records with a `record_date` and tenor fields such as `bc_10year`. Only the latest complete record in the input is selected. Missing tenors stay absent. Duplicate dates or malformed observations abort the import.

Both commands replace the corresponding local example CSV. They stage the original input under ignored `data/raw/` and the CSV alongside its destination, then replace each file atomically with the CSV last. A failure between replacements can leave a newer raw snapshot. Replay that snapshot with `--input` to retry.
