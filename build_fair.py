"""Stáhne Pinnacle (guest API) a Kambi, odečte marži a uloží férové pravděpodobnosti.

Výstup (větev `data`, jeden commit bez historie):
  fair.json     aktuální férové pravděpodobnosti pro skener v prohlížeči
  closing.json  poslední známá férová pravděpodobnost před začátkem (pro CLV), 3 dny zpět
"""
from __future__ import annotations

import json
import os
import sys
import time

from fair import derive, extra, kambi, model, moves, pinnacle

# klíč sportu -> možné názvy sportu na Pinnacle (první nalezený vyhrává)
PIN_SPORTS = {
    "basketbal": ["Basketball"],
    "hokej": ["Hockey"],
    "fotbal": ["Soccer"],
    "tenis": ["Tennis"],
    "šipky": ["Darts"],
    "alpské lyžování": ["Alpine Skiing"],
    "skoky na lyžích": ["Ski Jumping"],
    "biatlon": ["Biathlon"],
    "běh na lyžích": ["Cross Country"],
    "f1": ["Formula 1", "Formula One", "Auto Racing", "Motorsport"],
}
OUTRIGHT_SPORTS = {"alpské lyžování", "skoky na lyžích", "biatlon", "běh na lyžích", "f1"}
PROP_SPORTS = {"basketbal", "hokej", "fotbal"}


def r4(x):
    return round(x, 5)


def mkey(market: str, line) -> str:
    """Klíč trhu sdílený se skenerem v JS: 'ml2|', 'total|160.5', 'spread|-3.5'."""
    return f"{market}|" if line is None else f"{market}|{line:g}"


def main(out_dir: str = "out"):
    os.makedirs(out_dir, exist_ok=True)
    now = time.time()
    pg = pinnacle.PinnacleGuest()
    sports = pg.sports()
    per_sport, log = {}, []
    for key, names in PIN_SPORTS.items():
        sid = next((pinnacle.find_sport_id(sports, n) for n in names
                    if pinnacle.find_sport_id(sports, n) is not None), None)
        if sid is None:
            log.append(f"{key}: na Pinnacle teď není")
            continue
        try:
            per_sport[key] = pg.sport_data(sid)
        except Exception as e:
            log.append(f"{key}: chyba {str(e)[:60]}")
    snap = pinnacle.build_snapshot(per_sport)
    # ukázka surových dat pro sporty se závody (ladění formátu)
    sample = {}
    for key in OUTRIGHT_SPORTS & set(per_sport):
        mu, mk = per_sport[key]
        ids = [m.get("id") for m in mu[:6]]
        sample[key] = {"n_matchups": len(mu), "n_markets": len(mk),
                       "types": sorted({str(m.get("type")) for m in mu}),
                       "matchups": mu[:6], "markets": [r for r in mk if r.get("matchupId") in ids][:6]}
    # ukázka struktury trhů (období, góly týmů) pro jeden zápas z každého sportu
    for key in ("fotbal", "hokej", "basketbal", "tenis"):
        if key not in per_sport:
            continue
        mu, mk = per_sport[key]
        units = {}
        for m in mu:
            u = (str(m.get("units")), bool(m.get("parentId")), str(m.get("type")))
            units[str(u)] = units.get(str(u), 0) + 1
        sample[key + "_units"] = units
        top = [m for m in mu if m.get("type") == "matchup" and not m.get("parentId")]
        cnt = {}
        for r in mk:
            cnt[r.get("matchupId")] = cnt.get(r.get("matchupId"), 0) + 1
        top.sort(key=lambda m: -cnt.get(m.get("id"), 0))
        if top:
            mid = top[0]["id"]
            rows = [r for r in mk if r.get("matchupId") == mid]
            sample[key + "_markets"] = {"game": [p.get("name") for p in top[0].get("participants", [])],
                "summary": sorted({(r.get("type"), r.get("period"), r.get("side"), bool(r.get("isAlternate"))) for r in rows}, key=str),
                "team_total_rows": [r for r in rows if r.get("type") == "team_total"][:3],
                "period1_rows": [r for r in rows if r.get("period") == 1][:4]}
    with open(os.path.join(out_dir, "sample.json"), "w", encoding="utf-8") as f:
        json.dump(sample, f, ensure_ascii=False, indent=1)

    games = []
    for g in snap.games:
        if g["start_ts"] < now:
            continue
        m = {}
        for key, e in g["fair"].items():
            m[key] = {s: [r4(p), e["refs"][s]] for s, p in e["probs"].items()}
            m[key]["_l"] = e.get("limit")  # limit Pinnacle v USD (spolehlivost kurzu)
        props = []
        if g["sport"] in PROP_SPORTS:
            for pr in g["props"]:
                props.append({"k": pr["kind"], "pl": pr["player"], "l": pr["line"], "lim": pr.get("limit"),
                              "o": {s: [r4(p), pr["refs"][s]] for s, p in pr["probs"].items()}})
        if m or props:
            games.append({"s": g["sport"], "h": g["home"], "a": g["away"], "t": g["start_ts"],
                          "lg": g["league"], "m": m, "p": props})
    outrights = []
    for o in snap.outrights:
        if o["sport"] in OUTRIGHT_SPORTS:
            outrights.append({"s": o["sport"], "d": o["desc"], "t": o["start_ts"],
                              "r": {n: [r4(snap.index[ref]), ref] for n, ref in o["runners"].items()}})

    # pohyby kurzů Pinnacle (před sloučením s dalšími zdroji)
    hist_path = os.path.join(out_dir, "history.json")
    hist = {}
    if os.path.exists(hist_path):
        try:
            with open(hist_path, encoding="utf-8") as f:
                hist = json.load(f)
        except ValueError:
            hist = {}
    new_moves = moves.update_and_detect(hist, games, now)
    send = moves.should_alert(hist, new_moves, now)
    with open(hist_path, "w", encoding="utf-8") as f:
        json.dump(hist, f, separators=(",", ":"))
    log.append(f"pohyby: {len(new_moves)} nových, upozornění {'ano' if send else 'ne'}, sleduji {len(hist.get('p', {}))} výběrů")
    alert = moves.alert_text(new_moves, now) if send else None
    if os.environ.get("VB_TEST_ALERT"):
        alert = "Zkušební upozornění valuebotu – takhle ti přijde signál „teď skenuj“.\n\n" + (alert or "(teď žádný pohyb)")
    if alert:
        with open(os.path.join(out_dir, "alert.txt"), "w", encoding="utf-8") as f:
            f.write(alert)

    # další zdroje: Smarkets (burza) a Kalshi (predikční trh) – vážený průměr s Pinnacle
    try:
        sm = extra.smarkets_games(now, log=log)
    except Exception as e:
        sm = []
        log.append(f"smarkets: chyba {str(e)[:60]}")
    try:
        ka = extra.kalshi_events(log=log)
    except Exception as e:
        ka = []
        log.append(f"kalshi: chyba {str(e)[:60]}")
    games = extra.merge(games, sm, ka, log)
    # body hráčů NBA z Kalshi (jen linie, které Pinnacle nemá)
    try:
        extra.merge_player_points(games, extra.kalshi_player_points(log=log), log)
    except Exception as e:
        log.append(f"kalshi body hráčů: chyba {str(e)[:60]}")
    # kanadské body a góly hráčů NHL z Kalshi
    try:
        extra.merge_nhl_props(games, extra.kalshi_nhl_props(log=log), log)
    except Exception as e:
        log.append(f"kalshi NHL: chyba {str(e)[:60]}")

    # exotické fotbalové trhy z modelu skóre (po sloučení zdrojů)
    n_model = 0
    for g in games:
        if g["s"] == "fotbal":
            new = model.derive(g)
            if new:
                g["m"].update(new)
                n_model += 1
    log.append(f"model: exotické trhy pro {n_model} fotbalových zápasů")

    # parametry odvozených trhů (jiné linie, týmové góly/body, třetiny, čtvrtiny) – skener je dopočítá sám
    n_der = {}
    for g in games:
        d = derive.params(g)
        if d:
            g["d"] = d
            n_der[g["s"]] = n_der.get(g["s"], 0) + 1
    log.append("odvozené trhy: " + ", ".join(f"{k} {v}" for k, v in sorted(n_der.items())))

    kambi_games = {}
    for key in kambi.SPORT_PATH:
        try:
            payload = kambi.fetch(key)
            kambi_games[key] = [{"h": g["home"], "a": g["away"], "t": g["start_ts"],
                                 "m": {mkey(mk, line): {s: r4(p) for s, p in probs.items()}
                                       for (mk, line), probs in g["fair"].items()}}
                                for g in kambi.build(payload, key) if g["start_ts"] > now]
        except Exception as e:
            log.append(f"kambi {key}: nedostupné ({str(e)[:60]})")

    fair = {"generated": now, "games": games, "outrights": outrights, "kambi": kambi_games, "log": log, "moves": new_moves}
    with open(os.path.join(out_dir, "fair.json"), "w", encoding="utf-8") as f:
        json.dump(fair, f, ensure_ascii=False, separators=(",", ":"))

    # closing.json: přepisuje se, dokud událost nezačne; pak zůstane poslední hodnota (pro CLV).
    # Záznam = [pravděpodobnost (u dp: parametry), čas začátku, čas záznamu] – čas záznamu říká,
    # jak dlouho před začátkem je "závěrečný" kurz (CLV se hodnotí jen z kurzů těsně před začátkem).
    closing = {}
    prev = os.path.join(out_dir, "closing.json")
    if os.path.exists(prev):
        with open(prev, encoding="utf-8") as f:
            closing = {k: v for k, v in json.load(f).items() if v[1] and v[1] > now - 3 * 86400}
    for g in games:
        if g["t"] <= now:
            continue
        for e in g["m"].values():
            for sel, v in e.items():
                if not sel.startswith("_"):
                    closing[v[1]] = [v[0], g["t"], int(now)]
        for pr in g["p"]:
            for v in pr["o"].values():
                closing[v[1]] = [v[0], g["t"], int(now)]
        for tag, par in (g.get("d") or {}).items():
            if tag != "id":
                closing[f"dp:{g['d']['id']}{tag}"] = [par, g["t"], int(now)]  # CLV odvozených trhů (fair/dmath.prob_ref)
    for o in outrights:
        if o["t"] and o["t"] > now:
            for v in o["r"].values():
                closing[v[1]] = [v[0], o["t"], int(now)]
    with open(prev, "w", encoding="utf-8") as f:
        json.dump(closing, f, separators=(",", ":"))

    print(f"Celkem: {len(games)} zápasů, {sum(len(g['p']) for g in games)} props, "
          f"{len(outrights)} závodů; Kambi: {sum(len(v) for v in kambi_games.values())} zápasů")
    for line in log:
        print(" -", line)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "out")
