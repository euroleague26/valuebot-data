"""Pohyby férových kurzů Pinnacle: když ostrý trh prudce zlevní jednu stranu, Tipsport často chvíli drží
starý kurz -> signál "teď skenuj".

Bere se jen Pinnacle (před sloučením se Smarkets/Kalshi, aby výpadek zdroje nevypadal jako pohyb),
jen hlavní trhy s limitem >= MIN_LIMIT a zápasy do 24 h.
"""
from __future__ import annotations

import re

MAIN = re.compile(r"^(ml2|ml3|total|spread|tth|tta)(@6)?\|")
MIN_LIMIT = 500          # USD; pod tím je pohyb spíš šum
WINDOW = 75 * 60         # porovnání s minimem za posledních ~75 min (Pinnacle CDN drží data ~15 min)
KEEP = 3 * 3600
MIN_DP = 0.02            # pravděpodobnost výběru vzrostla aspoň o 2 p. b. ...
MIN_REL = 0.07           # ... a aspoň o 7 % relativně (kurz 2.00 -> 1.87); to přebije marži Tipsportu
REALERT = 3 * 3600
COOLDOWN = 45 * 60


def _iter(games, now):
    for g in games:
        if not (now + 10 * 60 < g["t"] <= now + 24 * 3600):
            continue
        for key, e in g["m"].items():
            if not MAIN.match(key) or (e.get("_l") or 0) < MIN_LIMIT:
                continue
            for sel, v in list(e.items()):
                if not sel.startswith("_"):
                    yield g, key, e, sel, v


def update_and_detect(hist: dict, games: list, now: float) -> list[dict]:
    """hist: {"p": {ref: [[ts, p], ...]}, "alerted": {ref: [ts, p]}} – upraví se na místě.
    games: zápasy jen s Pinnacle (před sloučením). Vrací nové pohyby, nejsilnější první."""
    ph = hist.setdefault("p", {})
    alerted = hist.setdefault("alerted", {})
    moves = []
    for g, key, e, sel, v in _iter(games, now):
        p, ref = v
        h = ph.setdefault(ref, [])
        past = [q for ts, q in h if now - WINDOW <= ts < now - 60]
        h.append([int(now), round(p, 4)])
        if not past:
            continue
        p0 = min(past)
        dp = p - p0
        if dp < MIN_DP or dp / p0 < MIN_REL:
            continue
        prev = alerted.get(ref)
        if prev and now - prev[0] < REALERT and p - prev[1] < MIN_DP:
            continue
        alerted[ref] = [int(now), round(p, 4), round(dp, 4)]
        moves.append({"s": g["s"], "h": g["h"], "a": g["a"], "t": g["t"], "lg": g.get("lg", ""), "key": key, "sel": sel,
                      "p0": round(p0, 4), "p": round(p, 4), "lim": e.get("_l"), "ref": ref})
    # označení trhů, které se pohnuly v posledních 2 h (skener je dá nahoru)
    for g, key, e, sel, v in _iter(games, now):
        a = alerted.get(v[1])
        if a and now - a[0] <= 2 * 3600:
            e.setdefault("_mv", {})[sel] = a[2] if len(a) > 2 else 0.0
    # úklid
    for ref in list(ph):
        ph[ref] = [x for x in ph[ref] if x[0] >= now - KEEP]
        if not ph[ref]:
            del ph[ref]
    for ref in list(alerted):
        if alerted[ref][0] < now - KEEP:
            del alerted[ref]
    # jedna zpráva na zápas a typ trhu: z alternativních linií jen ta nejbližší hlavní (p ~ 0.5)
    best = {}
    for m in moves:
        fam = m["key"].split("|")[0]
        k = (m["h"], m["a"], m["t"], fam, m["sel"] if fam.startswith(("total", "tth", "tta")) else "")
        if k not in best or abs(m["p"] - 0.5) < abs(best[k]["p"] - 0.5):
            best[k] = m
    moves = sorted(best.values(), key=lambda m: -(m["p"] / m["p0"]))
    return moves


def should_alert(hist: dict, moves: list, now: float) -> bool:
    """Nanejvýš jedno upozornění za 45 min, pokud nepřijde výrazně silnější pohyb (kurz o 15 % a víc)."""
    if not moves:
        return False
    last = hist.get("last_alert", 0)
    strong = max(m["p"] / m["p0"] for m in moves) >= 1.15
    if now - last >= COOLDOWN or strong:
        hist["last_alert"] = int(now)
        return True
    return False


SEL_CZ = {"home": "domácí", "away": "hosté", "draw": "remíza", "over": "více", "under": "méně"}
SPORT_EMO = {"fotbal": "⚽", "hokej": "🏒", "basketbal": "🏀", "tenis": "🎾", "šipky": "🎯"}


def describe(m: dict) -> str:
    mk, _, line = m["key"].partition("|")
    reg = " (základní doba)" if mk.endswith("@6") else ""
    mk = mk.replace("@6", "")
    team = m["h"] if m["sel"] == "home" else m["a"] if m["sel"] == "away" else None
    if mk in ("ml2", "ml3"):
        what = f"vítěz: {team}" if team else "remíza"
    elif mk == "spread":
        ln = float(line) if m["sel"] == "home" else -float(line)
        what = f"handicap {team} {ln:+g}" if ln else f"{team} bez remízy (handicap 0)"
    elif mk == "total":
        what = f"celkem {SEL_CZ[m['sel']]} než {line}"
    else:
        what = f"{m['h'] if mk == 'tth' else m['a']} {SEL_CZ[m['sel']]} než {line}"
    return (f"{SPORT_EMO.get(m['s'], '')} {m['h']} – {m['a']}: {what}{reg} — fér. kurz "
            f"{1 / m['p0']:.2f} → {1 / m['p']:.2f} (limit {int(m['lim'] or 0)} $)")


def alert_text(moves: list[dict], now: float, top: int = 8) -> str:
    import datetime as dt
    lines = [describe(m) for m in moves[:top]]
    more = f"\n… a dalších {len(moves) - top}" if len(moves) > top else ""
    try:
        from zoneinfo import ZoneInfo
        tz = ZoneInfo("Europe/Prague")
    except Exception:
        tz = dt.timezone(dt.timedelta(hours=1))
    t = dt.datetime.fromtimestamp(now, tz).strftime("%H:%M")
    return (f"Pohyb na Pinnacle ({t}) – teď skenuj. Napiš Claudovi „najdi value“.\n\n" + "\n".join(lines) + more)
