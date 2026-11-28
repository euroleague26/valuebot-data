"""Jednorázová sonda dostupnosti dalších zdrojů férových kurzů (bez přihlášení)."""
import json
from fair.http import Client

c = Client({"Accept": "application/json"})
TESTS = {
    "smarkets_events": "https://api.smarkets.com/v3/events/?type_domain=football&state=upcoming&limit=3&sort=start_datetime,id",
    "polymarket_sports": "https://gamma-api.polymarket.com/sports",
    "polymarket_events_nba": "https://gamma-api.polymarket.com/events?tag_slug=nba&closed=false&limit=2",
    "polymarket_events_epl": "https://gamma-api.polymarket.com/events?tag_slug=epl&closed=false&limit=2",
    "kalshi_nba": "https://api.elections.kalshi.com/trade-api/v2/markets?limit=3&status=open&series_ticker=KXNBAGAME",
    "kalshi_nhl": "https://api.elections.kalshi.com/trade-api/v2/markets?limit=3&status=open&series_ticker=KXNHLGAME",
    "kalshi_epl": "https://api.elections.kalshi.com/trade-api/v2/markets?limit=3&status=open&series_ticker=KXEPLGAME",
}
out = {}
for name, url in TESTS.items():
    try:
        raw = c.request("GET", url, retries=0).decode(errors="replace")
        out[name] = {"ok": True, "len": len(raw), "sample": raw[:1500]}
    except Exception as e:
        out[name] = {"ok": False, "err": str(e)[:300]}
# Smarkets: zkusit i trhy a quotes prvního zápasu
try:
    ev = json.loads(out["smarkets_events"]["sample"] if False else c.request("GET", TESTS["smarkets_events"], retries=0))["events"][0]
    mk = json.loads(c.request("GET", f"https://api.smarkets.com/v3/events/{ev['id']}/markets/", retries=0))
    mid = mk["markets"][0]["id"]
    q = c.request("GET", f"https://api.smarkets.com/v3/markets/{mid}/quotes/", retries=0).decode()
    ct = c.request("GET", f"https://api.smarkets.com/v3/markets/{mid}/contracts/", retries=0).decode()
    out["smarkets_quotes"] = {"ok": True, "event": ev.get("name"), "market": mk["markets"][0].get("name"), "quotes": q[:800], "contracts": ct[:600]}
except Exception as e:
    out["smarkets_quotes"] = {"ok": False, "err": str(e)[:300]}
print(json.dumps(out, ensure_ascii=False, indent=1))
