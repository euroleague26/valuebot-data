"""Kontrolní filtr z Kambi (Unibet) – veřejný offering feed, bez klíče.

Kambi NENÍ ostrá kancelář. Slouží jen jako pojistka: když je Tipsport pod férovým
kurzem Kambi, tip se nepošle (nejspíš chyba párování nebo zastaralý Pinnacle).
Když feed nefunguje, filtr se vypne a v logu je to vidět.
"""
from __future__ import annotations

from datetime import datetime

from .http import Client
from .pricing import devig_power

BASE = "https://eu-offering-api.kambicdn.com/offering/v2018/ub/listView/{sport}/all/all/all/matches.json"
SPORT_PATH = {"fotbal": "football", "tenis": "tennis", "šipky": "darts",
              "basketbal": "basketball", "hokej": "ice_hockey"}


def fetch(sport_key: str, client: Client | None = None) -> dict | None:
    path = SPORT_PATH.get(sport_key)
    if not path:
        return None
    client = client or Client({"Accept": "application/json"})
    return client.get_json(BASE.format(sport=path) + "?lang=en_GB&market=GB&useCombined=true")


def build(payload: dict, sport_key: str) -> list[dict]:
    """Vrací zápasy {home, away, start_ts, fair{(market,line): {sel: p}}}."""
    games = []
    for item in (payload or {}).get("events") or []:
        ev = item.get("event") or {}
        home, away = ev.get("homeName"), ev.get("awayName")
        try:
            ts = datetime.fromisoformat(str(ev.get("start")).replace("Z", "+00:00")).timestamp()
        except ValueError:
            continue
        if not home or not away or ev.get("state") == "STARTED":
            continue
        fair = {}
        for bo in item.get("betOffers") or []:
            kind = ((bo.get("betOfferType") or {}).get("englishName") or "").lower()
            outs = [o for o in bo.get("outcomes") or [] if o.get("odds") and o.get("status", "OPEN") == "OPEN"]
            types = {o.get("type"): o for o in outs}
            try:
                if kind == "match":
                    if {"OT_ONE", "OT_CROSS", "OT_TWO"} <= types.keys() and sport_key == "fotbal":
                        sels, key = [("home", "OT_ONE"), ("draw", "OT_CROSS"), ("away", "OT_TWO")], ("ml3", None)
                    elif {"OT_ONE", "OT_TWO"} <= types.keys() and "OT_CROSS" not in types and sport_key in ("tenis", "šipky"):
                        sels, key = [("home", "OT_ONE"), ("away", "OT_TWO")], ("ml2", None)
                    else:
                        continue
                elif kind in ("over/under", "total") and sport_key == "fotbal":
                    if not {"OT_OVER", "OT_UNDER"} <= types.keys():
                        continue
                    line = types["OT_OVER"].get("line")
                    if line is None:
                        continue
                    sels, key = [("over", "OT_OVER"), ("under", "OT_UNDER")], ("total", line / 1000)
                else:
                    continue
                odds = [types[t]["odds"] / 1000 for _, t in sels]
                probs = devig_power(odds)
            except (ValueError, KeyError, TypeError):
                continue
            fair.setdefault(key, {s: p for (s, _), p in zip(sels, probs)})
        if fair:
            games.append({"id": ev.get("id"), "home": home, "away": away, "start_ts": ts, "fair": fair})
    return games
