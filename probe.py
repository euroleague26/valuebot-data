"""Sonda 2: formát zápasových trhů Smarkets a Kalshi."""
import json
from fair.http import Client

c = Client({"Accept": "application/json"})
g = lambda u: json.loads(c.request("GET", u, retries=0))
out = {}
try:
    evs = g("https://api.smarkets.com/v3/events/?type=football_match&state=upcoming&limit=5&sort=start_datetime,id")["events"]
    out["sm_events"] = [{k: e.get(k) for k in ("id", "name", "start_datetime", "full_slug", "type", "parent_id")} for e in evs]
    ids = ",".join(e["id"] for e in evs[:2])
    mk = g(f"https://api.smarkets.com/v3/events/{ids}/markets/")["markets"]
    out["sm_markets"] = [{k: m.get(k) for k in ("id", "event_id", "name", "slug", "market_type", "state")} for m in mk[:8]]
    m1 = [m for m in mk if "winner" in (m.get("slug") or "") or (m.get("name") or "").lower() in ("full-time result", "match odds", "winner")][:1] or mk[:1]
    mid = m1[0]["id"]
    out["sm_contracts"] = g(f"https://api.smarkets.com/v3/markets/{mid}/contracts/")["contracts"][:4]
    out["sm_quotes"] = g(f"https://api.smarkets.com/v3/markets/{mid}/quotes/")
    vol = g(f"https://api.smarkets.com/v3/markets/{mid}/volumes/")
    out["sm_volume"] = vol
except Exception as e:
    out["sm_err"] = str(e)[:300]
for t in ("football_match", "tennis_match", "basketball_match", "ice_hockey_match"):
    try:
        out["sm_count_" + t] = len(g(f"https://api.smarkets.com/v3/events/?type={t}&state=upcoming&limit=500")["events"])
    except Exception as e:
        out["sm_count_" + t] = str(e)[:100]
try:
    m = g("https://api.elections.kalshi.com/trade-api/v2/markets?limit=3&status=open&series_ticker=KXNHLGAME")["markets"]
    out["kalshi_market_keys"] = sorted(m[0].keys())
    out["kalshi_markets"] = [{k: x.get(k) for k in ("ticker", "event_ticker", "title", "yes_sub_title", "no_sub_title", "yes_bid_dollars", "yes_ask_dollars", "volume", "liquidity_dollars", "open_interest", "expected_expiration_time", "occurrence_datetime", "rules_primary")} for x in m]
    ev = g(f"https://api.elections.kalshi.com/trade-api/v2/events/{m[0]['event_ticker']}")
    out["kalshi_event"] = {k: ev.get("event", {}).get(k) for k in ("event_ticker", "title", "sub_title", "series_ticker", "strike_date")}
    series = g("https://api.elections.kalshi.com/trade-api/v2/series?category=Sports")
    out["kalshi_series_game"] = [s["ticker"] for s in series.get("series", []) if s["ticker"].endswith("GAME")][:80]
except Exception as e:
    out["kalshi_err"] = str(e)[:300]
print(json.dumps(out, ensure_ascii=False, indent=1))
