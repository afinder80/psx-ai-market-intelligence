# Phase 1 audit and rollout
Branch: samawat-ai-trading-v2. Production main remains unchanged.
Baseline: f52cfbe9903d752433fce173811f665c19268133.
## Findings
- Latest successful market workflow (48869618286) logged missing CAPITALSTAKE_API_TOKEN and published no changes. Snapshot lastSuccessfulRefresh was 2026-09-22; 11 quote rows vs 765 reference symbols. Reference snapshot itself dated 2026-09-24.
- Missing credentials previously returned zero; adapter and updater invented timestamps. Partial feed retained old session fields and unvalidated signals. Dashboard hardcoded stale text and trusted persisted freshness flags. Local history treated null as zero; duplicate normalization and private import precedence were incomplete.
## Changes
- Require timezone-aware provider timestamps, reject stale/future/reversed/empty/duplicate payloads, fail on missing credentials, permit explicit generic-feed fallback, atomically replace only validated snapshot. Preserve sourced lifetime extrema separately. Never infer live data from ingest success.
- Capital Stake timestamps interpreted as PKT when provider sends time without timezone; date-only timestamps rejected. Percent unit assumed fractional based on prior adapter comments; verify with licensed sample. Index age uses oldest included index timestamp. Generic feed contract assumes all rows share asOf unless per-row asOf provided.
- Browser dynamically masks stale prices/indices, deduplicates symbols, disables unvalidated scores, preserves sourced lifetime ranges, distinguishes published reload from vendor refresh. Private imports must be timestamped and not older than active snapshot; stale private data stays historical. One-minute browser polling is not a vendor API call.
- Approximate weekday 09:00–16:00 PKT freshness window is 45 minutes; otherwise 96 hours. Not a verified exchange calendar or guarantee of live data. Replace with validated session calendar and feed SLA before strategy execution.
- Main-only guards for deployment and market/universe update jobs; new branch test workflow has read-only permission and no secrets.
## Rollout gates
1. Confirm CI and browser smoke test using fixtures; no live-data request from development branch.
2. Obtain a licensed feed whose terms permit public redistribution or switch to private deployment before configuring credentials. Configure CAPITALSTAKE_API_TOKEN or PSX_FEED_URL/PSX_FEED_TOKEN in GitHub Actions Secrets; never commit secrets. Verify provider payload, timestamp, percent units, symbol coverage, authorization, and market hours.
3. Verify real update and source timestamps, complete universe coverage, and no false live claims. Review changes and merge only after explicit approval. Keep trading disabled.

Follow-up hardening: a failed browser reload blanks the displayed quotes/indices; filters survive polling where possible; a private import cannot relabel unrelated public quotes, and previously imported index values are retained only at identical snapshot timestamps. Invalid OHLC ranges and negative volumes are suppressed. Browser integration still requires manual smoke testing. Dated closing files may use a nominal close timestamp inferred from file date, not an independently verified exact execution time.
