# PSX AI Market Intelligence

Independent PSX-first dashboard deployed on GitHub Pages.

## Data integrity

- No Yahoo Finance fallback.
- `data/universe.json` is the reference master for listed symbols/company/sector metadata.
- `data/market.json` contains market/model enrichment such as price, change, P/E, volume and scores.
- The UI unions both files by symbol, so a listed company remains visible even when no current price/model data is available.
- `Lowest Value` / `Highest Value` mean verified lifetime/all-available-history values where available; missing values remain blank.
- Public PSX website scraping is intentionally not used for automated redistribution.
- Live/delayed PSX market data must be supplied through an authorized/licensed feed before commercial redistribution.

## Universe master

The repository includes `scripts/update_universe.py` and `.github/workflows/update-universe.yml`.

The universe updater accepts JSON or CSV reference data and writes `data/universe.json`. It deliberately ignores market prices. Configure:

- `PSX_UNIVERSE_URL` — authorized/reference-data endpoint or user-controlled export based on the official PSX Companies Registrar.
- `PSX_UNIVERSE_TOKEN` — optional bearer token.

If the URL is not configured, the current universe file is left unchanged. The workflow checks once per weekday and can also be run manually.

The initial `data/universe.json` is a bootstrap master and is marked `complete: false` until the full official registrar/reference dataset is imported.

## Automated market update engine

The repository includes `scripts/update_market.py` and `.github/workflows/update-market.yml`.

When the following GitHub Actions secrets are configured, the workflow checks the authorized feed every 30 minutes on weekdays during the PSX trading-day window and commits a changed `data/market.json` snapshot back to `main`:

- `PSX_FEED_URL` — authorized JSON market-data endpoint.
- `PSX_FEED_TOKEN` — optional bearer token for the endpoint.

If `PSX_FEED_URL` is not configured, the workflow safely leaves the published snapshot unchanged.

### Feed contract

The updater accepts JSON shaped like:

```json
{
  "asOf": "2026-08-24T10:30:00+05:00",
  "provider": "PSX Licensed Feed",
  "market": {
    "kse100": 177000.0,
    "kse100Change": 0.2,
    "allShare": 107000.0,
    "allShareChange": 0.1,
    "ogti": 35000.0,
    "ogtiChange": 0.5
  },
  "stocks": [
    {
      "symbol": "KEL",
      "price": 7.25,
      "change": 1.1,
      "avgVol": 25000000,
      "pe": 8.2,
      "lowestValue": 1.23,
      "highestValue": 15.4
    }
  ]
}
```

The updater merges records by symbol, preserves existing verified historical extrema when the feed omits them, validates numeric values, records source timestamps, and marks the dataset as feed-backed only after a successful authorized ingest.


## Phase 1 development branch
See [audit and rollout gates](docs/phase1-audit.md). The development branch does not publish or run production feed updates. Missing credentials are errors, not successful data refreshes. A licensed source and permitted redistribution are required; no live execution is enabled.

## Phase 2 — Strategy & Backtesting Lab
Open `research.html` via a local HTTP server on the development branch. Includes a deterministic synthetic demo and private single-instrument historical CSV import, configurable EMA and filtered strategies, chronological holdout, trade journal and risk/cost controls. See [methodology and local setup](docs/phase2-research.md). No market feed, live execution or claimed investment performance.

## Phase 3 — Intelligence & Sentiment Lab
Open `intelligence.html` from the local dashboard. Private JSON import, synthetic demo, transparent research ranking, volume and peer-sector momentum, external AI/human news annotations, rumor flags and provenance export. See [methodology and limitations](docs/phase3-intelligence.md). No automated news collection or LLM calls, and no trading integration.

## Phase 4 — Broker Lab
Open `broker.html` for isolated mock execution, ledger reconciliation and read-only IBKR snapshot import. Local official-SDK adapter exports account balances, positions and daily OHLCV for paper login only. See [setup and limitations](docs/phase4-ibkr.md). No actual IBKR orders, no live-money execution or broker login in CI.

## Phase 5 — Automated historical replay
Open `replay.html` for persistent local simulation using Phase 2 indicators and Phase 3 point-in-time intelligence. Manual or timed historical replay, daily reports, audit export, risk halts and emergency stop. See [Phase 5 methodology](docs/phase5-replay.md). Optional local Node runner can be invoked by a user-configured OS scheduler for historical replay. No continuous live monitoring, installed scheduler or IBKR order transmission.

## Phase 6 — Risk Management Centre
Open `risk.html` for historical portfolio VaR/ES, volatility, correlations, concentration, liquidity, stress tests, configurable limits and optional reconciled Phase 5 model audit. Private imports and risk export; no execution integration. See [methodology and limitations](docs/phase6-risk.md).

## Phase 7 — unified executive workspace
Double-click `Start-Samawat.cmd` after extracting the development ZIP (Python 3.10+), or run `python scripts/launch_workspace.py`. Open `workspace.html` at 127.0.0.1:8000. Shared research settings, consolidated portfolio/replay diagnostics, published data health, all six labs and [release readiness checklist](docs/phase7-readiness.md). No production merge, live execution or automatic account sync.
