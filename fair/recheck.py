"""Živé ověření tipů těsně před odesláním.

fair.json obnovuje plánovaná akce GitHubu, která ve skutečnosti běží zhruba jednou za hodinu,
takže férový kurz může být 0–60 min starý. Tenhle modul stáhne čerstvé kurzy jen pro trhy,
na které skener našel tip (Pinnacle po zápasech, Kalshi po tickerech), a přepočítá EV a vklad.

  python -m fair.recheck fetch REF[,REF...] [out.json]   (běží v akci recheck – sandbox se na Pinnacle nedostane)
  python -m fair.recheck apply tipy.json recheck.json [bankroll]   (přepočet tipů ze skeneru)

Reference jsou stejné jako v fair.json / closing.json:
  m:{matchup}:ml3:None:away, m:{matchup}:ml3@6|:home   hlavní trhy Pinnacle
  p:{special}:{participant}                             props Pinnacle (střelci, body hráčů)
  x:m:{matchup}:ml3:None:dc|:1x                         dvojitá šance / bez remízy dopočtené z 1X2
  k:{ticker}:yes|no                                     Kalshi
Ostatní (model "n:…", odvozené "n:dp:…") živě ověřit nejde – zůstávají se značkou „neověřeno“.
"""
from __future__ import annotations

import json
import math
import sys
import time

from .http import Client
from .pinnacle import BASE, PinnacleGuest, Snapshot, _entries, _limit, _prices
from .pricing import devig_power

KA = "https://api.elections.kalshi.com/trade-api/v2"
KA_MAX_SPREAD = 0.06  # stejná mez jako při stavbě fair.json (extra.KA_PP_MAX_SPREAD)


def parse_ref(ref: str):
    """-> (zdroj, id, zbytek) nebo None. zdroj: 'm', 'p', 'x', 'k'."""
    parts = str(ref).split(":")
    if len(parts) >= 3 and parts[0] == "m":
        return "m", parts[1], ref
    if len(parts) == 3 and parts[0] == "p":
        return "p", parts[1], ref
    if len(parts) >= 4 and parts[0] == "x" and parts[1] == "m":
        return "x", parts[2], ref
    if len(parts) == 3 and parts[0] == "k":
        return "k", parts[1], ref
    return None


def dc_probs(ml3: dict) -> dict:
    """Dvojitá šance a bez remízy z férového 1X2."""
    h, d, a = ml3["home"], ml3["draw"], ml3["away"]
    return {"dc|": {"1x": h + d, "12": h + a, "x2": d + a},
            "dnb|": {"home": h / (h + a), "away": a / (h + a)}}


def pin_main(rows: list, mid) -> dict:
    """Řádky trhů jednoho zápasu -> {ref: (p, limit)} vč. dopočtené dvojité šance."""
    snap = Snapshot()
    entries = _entries(rows, int(mid) if str(mid).isdigit() else mid, "", snap)
    out = {}
    for key, e in entries.items():
        for sel, ref in e["refs"].items():
            out[ref] = (e["probs"][sel], e["limit"])
    ml3 = entries.get("ml3|")
    if ml3 and {"home", "draw", "away"} <= set(ml3["probs"]):
        for k, probs in dc_probs(ml3["probs"]).items():
            for sel, p in probs.items():
                out[f"x:m:{mid}:ml3:None:{k}:{sel}"] = (p, ml3["limit"])
    return out


def pin_special(rows: list, sid) -> dict:
    """Řádky speciálu (dá gól ano/ne, body hráče over/under) -> {p:sid:pid: (p, limit)}."""
    prices, lim = [], None
    for r in rows:
        if r.get("period", 0) != 0 or r.get("status") not in (None, "open"):
            continue
        lim = _limit(r) if lim is None else lim
        for p in _prices(r):
            if p.get("participantId") is not None:
                prices.append((p["participantId"], p["dec"]))
    if len(prices) != 2:
        return {}
    probs = devig_power([d for _, d in prices])
    return {f"p:{sid}:{pid}": (p, lim) for (pid, _), p in zip(prices, probs)}


def kalshi_prob(market: dict, side: str):
    """Střed bid/ask strany YES; pro NO doplněk. None, když je trh prázdný nebo moc široký."""
    try:
        bid, ask = float(market.get("yes_bid_dollars") or 0), float(market.get("yes_ask_dollars") or 0)
    except (TypeError, ValueError):
        return None
    if bid <= 0 or ask <= 0 or ask - bid > KA_MAX_SPREAD or market.get("status") not in (None, "open", "active"):
        return None
    mid = (bid + ask) / 2
    return mid if side == "yes" else 1 - mid


def pin_rows(pin: PinnacleGuest, gid) -> list:
    """Trhy jednoho zápasu/speciálu. Guest API občas vrátí 401 -> zkusit znovu a pak přes related."""
    last = None
    for url in (f"{BASE}/matchups/{gid}/markets/straight", f"{BASE}/matchups/{gid}/markets/straight",
                f"{BASE}/matchups/{gid}/markets/related/straight"):
        try:
            rows = pin.client.get_json(url) or []
            return [r for r in rows if str(r.get("matchupId")) == str(gid)] if "related" in url else rows
        except Exception as e:
            last = e
            time.sleep(1)
    raise last


def fetch(refs: list[str], client: Client | None = None) -> dict:
    pin = PinnacleGuest(client)
    kc = client or Client({"Accept": "application/json"})
    got, log = {}, []
    groups: dict = {}
    for ref in refs:
        pr = parse_ref(ref)
        if pr:
            groups.setdefault((pr[0] if pr[0] != "x" else "m", pr[1]), []).append(ref)
    for (src, gid), rs in groups.items():
        try:
            if src == "k":
                j = kc.get_json(f"{KA}/markets/{gid}")
                m = j.get("market") or {}
                for ref in rs:
                    p = kalshi_prob(m, ref.rsplit(":", 1)[1])
                    if p is not None:
                        got[ref] = {"p": round(p, 5), "lim": None}
                continue
            rows = pin_rows(pin, gid)
            table = pin_main(rows, gid) if src == "m" else pin_special(rows, gid)
            for ref in rs:
                if ref in table:
                    p, lim = table[ref]
                    got[ref] = {"p": round(p, 5), "lim": lim}
            missing = [r for r in rs if r not in got]
            if missing:
                log.append(f"{src}:{gid}: trh už není vypsaný ({', '.join(missing)})")
        except Exception as e:  # jeden zápas nesmí shodit ostatní
            log.append(f"{src}:{gid}: {str(e)[:120]}")
    return {"generated": time.time(), "refs": got, "log": log}


# --- přepočet tipů -----------------------------------------------------------------

def kelly(p: float, odds: float, bankroll: float, frac: float, max_pct=0.02, min_stake=20, rounding=10) -> int:
    b = odds - 1
    if b <= 0:
        return 0
    f = (p * odds - 1) / b
    if f <= 0:
        return 0
    s = math.floor(bankroll * min(f * frac, max_pct) / rounding) * rounding
    return int(s) if s >= min_stake else 0


def kelly_frac(src: str) -> float:
    s = str(src or "P")
    return 0.25 if s.startswith("P") else 0.125


def apply(tips: list[dict], live: dict, bankroll: float = 10000) -> list[dict]:
    """Každý tip doplní o živou pravděpodobnost. status: ok / zmizel (EV pod prahem) / neověřeno."""
    out = []
    for t in tips:
        r = dict(t)
        hit = live.get("refs", {}).get(t.get("ref"))
        min_ev = t.get("min_ev")
        min_ev = (min_ev / 100 if min_ev and min_ev > 1 else min_ev) if min_ev is not None else 0.03
        if not hit:
            r["live"] = None
            r["status"] = "neověřeno"
        else:
            p = hit["p"]
            ev = p * t["odds"] - 1
            r["live"] = {"p": p, "fair_odds": round(1 / p, 3), "ev": round(ev * 100, 1), "lim": hit.get("lim")}
            if ev < min_ev:
                r["status"] = "zmizel"
                r["stake"] = 0
            else:
                r["status"] = "ok"
                r["stake"] = kelly(p, t["odds"], bankroll, kelly_frac(t.get("src")))
                if r["stake"] == 0:
                    r["status"] = "zmizel"
        out.append(r)
    return out


def main(argv: list[str]) -> int:
    if len(argv) >= 2 and argv[0] == "fetch":
        refs = [r for r in argv[1].replace("\n", ",").split(",") if r.strip()]
        res = fetch([r.strip() for r in refs])
        path = argv[2] if len(argv) > 2 else "recheck.json"
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"asked": refs, **res}, f, ensure_ascii=False)
        print(f"ověřeno {len(res['refs'])}/{len(refs)}")
        for line in res["log"]:
            print(line)
        return 0
    if len(argv) >= 3 and argv[0] == "apply":
        tips = json.load(open(argv[1], encoding="utf-8"))
        live = json.load(open(argv[2], encoding="utf-8"))
        bk = float(argv[3]) if len(argv) > 3 else 10000
        age = round((time.time() - live.get("generated", 0)) / 60, 1)
        res = apply(tips, live, bk)
        print(f"živé kurzy staré {age} min")
        for r in res:
            lv = r["live"]
            was = f"EV {r['ev']}% fér {r['fair_odds']}"
            now = f"→ EV {lv['ev']}% fér {lv['fair_odds']}" if lv else "→ bez živého kurzu"
            print(f"{r['status']:10} | {r['name']} | {r.get('label') or r['market'] + ' ' + str(r['selection']) + ' ' + str(r.get('line') or '') + ' ' + str(r.get('player') or '')} | @{r['odds']} | {was} {now} | {r['stake']} Kč")
        print("JSON " + json.dumps([r for r in res if r["status"] != "zmizel"], ensure_ascii=False))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
