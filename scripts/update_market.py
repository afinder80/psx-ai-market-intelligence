#!/usr/bin/env python3
"""Merge an authorized PSX market-data feed into data/market.json.

Supported modes:
- Capital Stake authorized PSX API (PSX_PROVIDER=capitalstake)
- Generic normalized JSON feed (PSX_FEED_URL)

The updater is read-only with respect to the market. It never places orders.
"""

from __future__ import annotations

import json
import math
import tempfile
import os
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MARKET_FILE = ROOT / "data" / "market.json"

ALLOWED_MARKET_FIELDS = {
    "kse100", "kse100Change", "allShare", "allShareChange", "ogti", "ogtiChange"
}
NUMERIC_STOCK_FIELDS = {
    "price", "change", "avgVol", "pe", "lowestValue", "highestValue",
    "volume", "open", "dayHigh", "dayLow", "previousClose",
    "upperCircuit", "lowerCircuit", "marketCap", "freeFloat", "high52", "low52",
}
TEXT_STOCK_FIELDS = {"company", "sector", "listedIn"}


def number(value, *, positive=False):
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("boolean is not a numeric market value")
    try:
        n = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"invalid numeric value: {value!r}") from exc
    if not math.isfinite(n):
        raise ValueError("non-finite market value")
    if positive and n <= 0:
        raise ValueError(f"expected positive value, got {n}")
    return n


def normalize_number(n):
    if n is None:
        return None
    return int(n) if float(n).is_integer() else round(float(n), 6)


def fetch_feed(url: str, token: str | None) -> dict:
    headers = {"Accept": "application/json", "User-Agent": "psx-ai-market-intelligence/1.2"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as response:
        if response.status != 200:
            raise RuntimeError(f"feed returned HTTP {response.status}")
        payload = json.load(response)
    if not isinstance(payload, dict):
        raise ValueError("feed payload must be a JSON object")
    return payload


def provider_feed() -> dict | None:
    provider = os.getenv("PSX_PROVIDER", "").strip().lower()
    if provider == "capitalstake":
        token = os.getenv("CAPITALSTAKE_API_TOKEN", "").strip()
        if token:
            from capitalstake_adapter import build_feed
            return build_feed(token)
        # Explicitly configured generic feed is a supported fallback.
        if not os.getenv("PSX_FEED_URL", "").strip():
            raise RuntimeError("CAPITALSTAKE_API_TOKEN or PSX_FEED_URL must be configured")

    url = os.getenv("PSX_FEED_URL", "").strip()
    token = os.getenv("PSX_FEED_TOKEN", "").strip() or None
    if not url:
        raise RuntimeError("No authorized feed is configured")
    return fetch_feed(url, token)


def parse_as_of(value) -> str:
    if not value or not isinstance(value, str) or len(value.strip()) <= 10:
        raise ValueError("provider asOf timestamp with timezone is required")
    try:
        dt = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
        if dt.tzinfo is None or dt.utcoffset() is None:
            raise ValueError("timezone required")
    except ValueError as exc:
        raise ValueError("invalid provider asOf timestamp") from exc
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


def epoch(value):
    return datetime.fromisoformat(parse_as_of(value)).timestamp()


def validate_age(value, now=None):
    now = datetime.now(timezone.utc).timestamp() if now is None else now
    age = now - epoch(value)
    if age < -300 or age > 96 * 3600:
        raise ValueError("provider timestamp outside accepted ingestion window")
    return parse_as_of(value)


SESSION_FIELDS = {"price", "change", "volume", "open", "dayHigh", "dayLow",
                  "previousClose", "high", "low", "ldcp"}
SCORE_FIELDS = {"tactical", "entryQuality", "medium", "long", "conviction", "confidence"}


def canonical_rows(rows):
    result = {}
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("stock row must be an object")
        symbol = str(row.get("symbol") or "").strip().upper()
        if not symbol:
            raise ValueError("stock symbol required")
        if symbol in result:
            raise ValueError(f"duplicate symbol: {symbol}")
        result[symbol] = dict(row, symbol=symbol)
    return result


def new_stock(symbol: str, incoming: dict) -> dict:
    return {
        "symbol": symbol,
        "company": str(incoming.get("company") or incoming.get("name") or symbol).strip(),
        "sector": str(incoming.get("sector") or "Unclassified").strip(),
        "listedIn": str(incoming.get("listedIn") or "").strip(),
        "price": None,
        "change": None,
        "pe": None,
        "avgVol": None,
        "lowestValue": None,
        "highestValue": None,
        "historicalSource": None,
        "tactical": 0,
        "entryQuality": 0,
        "medium": 0,
        "long": 0,
        "conviction": 0,
        "confidence": 0,
        "state": "UNSCORED",
        "risk": "DATA ONLY",
        "paperSignal": False,
        "liveEligible": False,
    }


def merge(existing: dict, feed: dict) -> tuple[dict, int, int]:
    if not isinstance(existing.get("stocks"), list):
        raise ValueError("data/market.json has no stocks array")

    feed_stocks = feed.get("stocks", [])
    if not isinstance(feed_stocks, list):
        raise ValueError("feed stocks must be an array")

    as_of = validate_age(feed.get("asOf") or feed.get("as_of"))
    old_as_of = existing.get("meta", {}).get("lastSuccessfulRefresh")
    if old_as_of and epoch(as_of) < epoch(old_as_of):
        raise ValueError("feed snapshot is older than stored snapshot")
    by_symbol = canonical_rows(existing["stocks"])
    existing["stocks"] = list(by_symbol.values())
    incoming_rows = canonical_rows(feed_stocks)
    if not incoming_rows:
        raise ValueError("feed contains no stock rows")
    updated = 0
    added = 0

    for symbol, incoming in incoming_rows.items():
        if incoming.get("price") is None:
            raise ValueError(f"{symbol}: missing price")
        row_as_of = validate_age(incoming.get("asOf") or as_of)
        if epoch(row_as_of) > epoch(as_of) + 300:
            raise ValueError(f"{symbol}: timestamp after feed asOf")
        prior = by_symbol.get(symbol, {})
        prior_as_of = prior.get("quoteAsOf") or prior.get("verifiedAt") or old_as_of
        if prior_as_of and epoch(row_as_of) < epoch(prior_as_of):
            raise ValueError(f"{symbol}: quote older than stored quote")
        incoming = dict(incoming)
        for canonical, alias in (("dayHigh", "high"), ("dayLow", "low"), ("previousClose", "ldcp")):
            if incoming.get(canonical) is None and incoming.get(alias) is not None:
                incoming[canonical] = incoming[alias]

        if symbol not in by_symbol:
            target = new_stock(symbol, incoming)
            existing["stocks"].append(target)
            by_symbol[symbol] = target
            added += 1
        else:
            target = by_symbol[symbol]

        before = json.dumps(target, sort_keys=True)
        # Never retain old session OHLC/volume or model scores in a new quote.
        for field in SESSION_FIELDS | SCORE_FIELDS:
            target.pop(field, None)
        target.update({"quoteAsOf": row_as_of, "state": "UNSCORED", "risk": "DATA ONLY",
                       "paperSignal": False, "liveEligible": False})

        for field in TEXT_STOCK_FIELDS:
            raw = incoming.get(field)
            if raw is not None and str(raw).strip():
                target[field] = str(raw).strip()
        if incoming.get("name") and not incoming.get("company"):
            target["company"] = str(incoming["name"]).strip()

        for field in NUMERIC_STOCK_FIELDS:
            if field not in incoming or incoming[field] is None:
                continue
            if field in {"lowestValue", "highestValue"} and not incoming.get("historicalSource"):
                continue  # lifetime extrema require explicit provenance
            n = number(incoming[field], positive=(field == "price"))
            if field == "volume" and n < 0:
                raise ValueError(f"{symbol}: negative volume")
            target[field] = normalize_number(n)
        if incoming.get("historicalSource") and all(incoming.get(k) is not None for k in ("lowestValue", "highestValue")):
            target["historicalSource"] = str(incoming["historicalSource"])
        elif incoming.get("historicalSource") and any(incoming.get(k) is not None for k in ("lowestValue", "highestValue")):
            raise ValueError(f"{symbol}: lifetime extrema must be supplied as a sourced pair")
        if target.get("dayLow") is not None and target.get("dayHigh") is not None and target["dayLow"] > target["dayHigh"]:
            raise ValueError(f"{symbol}: dayLow exceeds dayHigh")

        lo, hi, px = target.get("lowestValue"), target.get("highestValue"), target.get("price")
        if lo is not None and hi is not None and float(lo) > float(hi):
            raise ValueError(f"{symbol}: lowestValue is greater than highestValue")
        if px is not None and float(px) <= 0:
            raise ValueError(f"{symbol}: price must be positive")

        if json.dumps(target, sort_keys=True) != before:
            updated += 1

    # An omitted stock is reference-only, not a fresh quote.
    for symbol, target in by_symbol.items():
        if symbol not in incoming_rows:
            for field in SESSION_FIELDS | SCORE_FIELDS:
                target.pop(field, None)
            target.update({"quoteAsOf": None, "state": "NO CURRENT QUOTE",
                           "risk": "DO NOT USE", "paperSignal": False, "liveEligible": False})
    existing["stocks"].sort(key=lambda s: str(s.get("symbol", "")))

    incoming_market = feed.get("market") or {}
    if not isinstance(incoming_market, dict):
        raise ValueError("feed market must be an object")
    existing["market"] = {}
    index_as_of = validate_age(feed.get("indexAsOf") or as_of) if any(incoming_market.get(k) is not None for k in ALLOWED_MARKET_FIELDS) else None
    if index_as_of and epoch(index_as_of) > epoch(as_of) + 300:
        raise ValueError("index timestamp after feed asOf")
    for field in ALLOWED_MARKET_FIELDS:
        if field in incoming_market and incoming_market[field] is not None:
            existing["market"][field] = normalize_number(number(incoming_market[field]))

    provider = str(feed.get("provider") or "Authorized PSX market-data feed")
    meta = existing.setdefault("meta", {})
    meta.update({
        "dataset": f"Authorized market snapshot — {as_of}",
        "live": False,  # licensed snapshot is not proof of streaming real-time data
        "authorizedFeedConnected": True,
        "stockDataFresh": True,
        "indexDataFresh": index_as_of is not None,
        "indexAsOf": index_as_of,
        "quoteCount": len(incoming_rows),
        "dataProvider": provider,
        "lastSuccessfulRefresh": as_of,
        "lastIngestedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "feedMode": "authorized",
        "universeSize": len(existing["stocks"]),
    })
    return existing, updated, added


def main() -> int:
    feed = provider_feed()
    if feed is None:
        raise RuntimeError("authorized feed unavailable")

    with MARKET_FILE.open("r", encoding="utf-8") as fh:
        existing = json.load(fh)
    merged, count, added = merge(existing, feed)
    # Atomic replacement preserves last known-good snapshot on failure.
    fd, tmp = tempfile.mkstemp(dir=MARKET_FILE.parent, prefix=".market-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(merged, fh, indent=2, ensure_ascii=False, allow_nan=False)
            fh.write("\n")
        os.replace(tmp, MARKET_FILE)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    print(
        f"Authorized feed merged successfully; {count} records changed, "
        f"{added} new symbols added, {len(merged['stocks'])} total symbols."
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"Market update failed: {exc}", file=sys.stderr)
        raise SystemExit(1)
