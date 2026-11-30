"""Další zdroje férových pravděpodobností bez přihlášení: burza Smarkets a predikční trh Kalshi.

Používá se jen střed mezi nákupní a prodejní cenou, a to pouze tam, kde je rozpětí úzké
(<= MAX_SPREAD), jinak je cena příliš nepřesná. Pravděpodobnosti se normalizují na součet 1.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone

from .http import Client
from .matching import match_event, name_similarity

MAX_SPREAD = 0.03
SM = "https://api.smarkets.com/v3"
KA = "https://api.elections.kalshi.com/trade-api/v2"

SM_TYPES = {"fotbal": "football_match", "tenis": "tennis_match", "basketbal": "basketball_match",
            "hokej": "ice_hockey_match"}


def _ts(s):
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _chunks(xs, n):
    for i in range(0, len(xs), n):
        yield xs[i:i + n]


def _normalize(mids: dict) -> dict | None:
    total = sum(mids.values())
    if not (0.95 <= total <= 1.05):
        return None
    return {k: v / total for k, v in mids.items()}


# ---------------------------------------------------------------- Smarkets
def smarkets_games(now: float, horizon_h: float = 40, client: Client | None = None, log: list | None = None) -> list[dict]:
    """Zápasy ze Smarkets s férovými pravděpodobnostmi (střed bid/offer, úzké rozpětí)."""
    c = client or Client({"Accept": "application/json"})
    log = log if log is not None else []
    games = []
    for sport, typ in SM_TYPES.items():
        evs, url = [], f"{SM}/events/?type={typ}&state=upcoming&limit=50&sort=start_datetime,id"
        try:
            for _ in range(12):  # stránkování po 50
                page = c.get_json(url)
                evs.extend(page.get("events") or [])
                nxt = (page.get("pagination") or {}).get("next_page")
                last = _ts(evs[-1].get("start_datetime")) if evs else None
                if not nxt or (last and last > now + horizon_h * 3600):
                    break
                url = f"{SM}/events/{nxt}" if nxt.startswith("?") else nxt
        except Exception as e:
            log.append(f"smarkets {sport}: {str(e)[:60]}")
            if not evs:
                continue
        evs = [e for e in evs if (_ts(e.get("start_datetime")) or 0) > now and _ts(e["start_datetime"]) < now + horizon_h * 3600
               and " vs " in (e.get("name") or "")]
        by_event = {}
        for chunk in _chunks([e["id"] for e in evs], 40):
            try:
                mks = c.get_json(f"{SM}/events/{','.join(chunk)}/markets/")["markets"]
            except Exception as e:
                log.append(f"smarkets {sport} markets: {str(e)[:60]}")
                continue
            for m in mks:
                mt = (m.get("market_type") or {})
                name, param = mt.get("name"), mt.get("param")
                if m.get("state") != "open":
                    continue
                if name == "WINNER_3_WAY":
                    key = ("ml3", None)
                elif name == "WINNER_2_WAY":
                    key = ("ml2", None)
                elif name == "OVER_UNDER" and sport == "fotbal" and param == "2.5":
                    key = ("total", 2.5)
                else:
                    continue
                by_event.setdefault(m["event_id"], {})[m["id"]] = key
        mids_all = [mid for d in by_event.values() for mid in d]
        contracts, quotes = {}, {}
        for chunk in _chunks(mids_all, 40):
            try:
                for ct in c.get_json(f"{SM}/markets/{','.join(chunk)}/contracts/")["contracts"]:
                    contracts.setdefault(ct["market_id"], []).append(ct)
                quotes.update(c.get_json(f"{SM}/markets/{','.join(chunk)}/quotes/"))
            except Exception as e:
                log.append(f"smarkets {sport} quotes: {str(e)[:60]}")
        n_ok = 0
        for e in evs:
            h, a = e["name"].split(" vs ", 1)
            g = {"s": sport, "h": h.strip(), "a": a.strip(), "t": _ts(e["start_datetime"]),
                 "lg": "Smarkets " + "/".join((e.get("full_slug") or "").split("/")[2:4]), "m": {}}
            for mid, key in by_event.get(e["id"], {}).items():
                mids, refs = {}, {}
                for ct in contracts.get(mid, []):
                    typ_c = (ct.get("contract_type") or {}).get("name")
                    sel = {"HOME": "home", "AWAY": "away", "DRAW": "draw", "OVER": "over", "UNDER": "under"}.get(typ_c)
                    q = quotes.get(ct["id"]) or {}
                    bids = [b["price"] for b in q.get("bids") or []]
                    offers = [o["price"] for o in q.get("offers") or []]
                    if not sel or not bids or not offers:
                        mids = None
                        break
                    bid, ask = max(bids) / 10000, min(offers) / 10000
                    if ask - bid > MAX_SPREAD or ask <= bid:
                        mids = None
                        break
                    mids[sel] = (bid + ask) / 2
                    refs[sel] = f"s:{ct['id']}"
                if not mids:
                    continue
                want = {"ml3": {"home", "draw", "away"}, "ml2": {"home", "away"}, "total": {"over", "under"}}[key[0]]
                if set(mids) != want:
                    continue
                probs = _normalize(mids)
                if probs:
                    g["m"][key] = {"probs": probs, "refs": refs}
            if g["m"]:
                games.append(g)
                n_ok += 1
        log.append(f"smarkets {sport}: {len(evs)} zápasů, s likvidním trhem {n_ok}")
    return games


# ---------------------------------------------------------------- Kalshi
KA_SPORT = [(re.compile(r"^KX(NBA|NCAAMB|WNBA|EUROLEAGUE|EUROBASKET|NBL|ACB|BBL|VTB|GBL)"), "basketbal"),
            (re.compile(r"^KX(NHL|DEL|SHL|KHL|AHL|LIIGA|NLA|CZEELH)"), "hokej"),
            (re.compile(r"^KX(ATP|WTA)"), "tenis")]
# soutěže, které má i Tipsport (zbytek ~430 sérií by byl zbytečný počet dotazů)
KA_RELEVANT = re.compile(r"NBA|NHL|NCAAMB|EUROLEAGUE|EPL|LALIGA|SERIEA|BUNDESLIGA|LIGUE1|UCL|UEL|UECL|CZE|DEL|ATP|WTA|"
                         r"EREDIV|PORTUG|SUPERLIG|MLS|EFL|SCOT|BELG|SWISS|AUT|POL|DEN|NOR|SWE|GRE|SPL|SAUDI|KHL|SHL|LIIGA")
MONTHS = {m: i for i, m in enumerate(["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"], 1)}


def _ka_sport(series: str) -> str:
    for rx, sport in KA_SPORT:
        if rx.search(series):
            return sport
    return "fotbal"


def _ka_date(event_ticker: str):
    m = re.search(r"-(\d{2})([A-Z]{3})(\d{2})", event_ticker)
    if not m or m.group(2) not in MONTHS:
        return None
    return datetime(2000 + int(m.group(1)), MONTHS[m.group(2)], int(m.group(3)), tzinfo=timezone.utc).timestamp()


def kalshi_events(client: Client | None = None, log: list | None = None, max_series: int = 120) -> list[dict]:
    """Zápasové trhy Kalshi: {sport, title, day_ts, outcomes: {jméno: (p, ref)}} (úzké rozpětí)."""
    c = client or Client({"Accept": "application/json"})
    log = log if log is not None else []
    try:
        all_series = [s["ticker"] for s in c.get_json(f"{KA}/series?category=Sports").get("series", [])]
        series = [t for t in all_series if (t.endswith("GAME") or t.endswith("MATCH")) and KA_RELEVANT.search(t)]
        # průzkum: hráčské série NHL (body, góly) – podle logu se doplňuje KA_PROP_SERIES
        log.append("kalshi série NHL: " + ",".join(sorted(t for t in all_series if t.startswith("KXNHL") and not t.endswith("GAME"))[:25]))
    except Exception as e:
        log.append(f"kalshi series: {str(e)[:60]}")
        return []
    events = {}
    for st in series[:max_series]:
        try:
            mks = c.get_json(f"{KA}/markets?status=open&limit=1000&series_ticker={st}").get("markets", [])
        except Exception:
            continue
        for m in mks:
            events.setdefault(m["event_ticker"], {"series": st, "markets": []})["markets"].append(m)
    out = []
    for et, ev in events.items():
        day = _ka_date(et)
        mids, refs = {}, {}
        ok = True
        for m in ev["markets"]:
            try:
                bid, ask = float(m.get("yes_bid_dollars") or 0), float(m.get("yes_ask_dollars") or 0)
            except ValueError:
                ok = False
                break
            if bid <= 0 or ask <= 0 or ask - bid > MAX_SPREAD:
                ok = False
                break
            name = m.get("yes_sub_title") or m.get("title") or ""
            mids[name] = (bid + ask) / 2
            refs[name] = f"k:{m['ticker']}"
        if not ok or len(mids) < 2 or day is None:
            continue
        probs = _normalize(mids)
        if probs:
            out.append({"sport": _ka_sport(ev["series"]), "series": ev["series"], "day_ts": day, "event": et,
                        "outcomes": {n: (p, refs[n]) for n, p in probs.items()}})
    log.append(f"kalshi: {len(series)} sérií, {len(events)} zápasů, s úzkým rozpětím {len(out)}")
    return out


# ---------------------------------------------------------------- slučování
def pin_weight(limit) -> float:
    if limit is None:
        return 1.0
    return 3.0 if limit >= 2000 else (2.0 if limit >= 500 else 1.0)


W_SMARKETS, W_KALSHI = 2.0, 1.0
# Vedlejší zdroj (Smarkets, Kalshi), který se od Pinnacle s limitem >= 500 USD liší víc než o MAX_DEV,
# je skoro jistě jiný zápas nebo jiný trh (29. 11. 2026: NBA Sacramento–Minnesota dostal Kalshi
# z univerzitního zápasu, 22 % -> 28 %) – zahodí se.
MAX_DEV, MAX_DEV_MIN_LIMIT = 0.04, 500.0


def _ka_league_ok(series: str, lg: str) -> bool:
    """Kalshi série musí odpovídat soutěži Pinnacle tam, kde se jména týmů překrývají (NBA × NCAA × WNBA)."""
    lg = (lg or "").upper()
    if "NCAA" in series:
        return "NCAA" in lg
    if "WNBA" in series:
        return "WNBA" in lg
    if "NBA" in series:
        return lg == "NBA" or lg.startswith("NBA ")
    if "NHL" in series:
        return lg == "NHL" or lg.startswith("NHL ")
    return True


def merge(games: list[dict], sm_games: list[dict], ka_events: list[dict], log: list) -> list[dict]:
    """games: hlavní zápasy z Pinnacle ve formátu fair.json (m: key -> {sel: [p, ref], '_l': limit}).

    Upraví pravděpodobnosti na vážený průměr zdrojů a přidá zápasy, které má jen Smarkets.
    """
    for g in games:
        g.setdefault("_srcs", {})  # key -> list of (weight, probs)
        for key, e in g["m"].items():
            if key.startswith(("ml2|", "ml3|", "total|")):
                g["_srcs"][key] = [("P", pin_weight(e.get("_l")), {s: v[0] for s, v in e.items() if not s.startswith("_")})]

    def cands(sport):
        return [{"home": g["h"], "away": g["a"], "start_ts": g["t"], "g": g} for g in games if g["s"] == sport]

    from_sm = 0
    added = []
    for sg in sm_games:
        m = match_event({"home": sg["h"], "away": sg["a"], "start_ts": sg["t"]}, cands(sg["s"]), 20, 0.62, 0.08)
        if m:
            g, swapped = m[0]["g"], m[1]
            for (mk, line), e in sg["m"].items():
                key = f"{mk}|" if line is None else f"{mk}|{line:g}"
                probs = dict(e["probs"])
                if swapped:
                    probs = {{"home": "away", "away": "home"}.get(s, s): p for s, p in probs.items()}
                if key in g["_srcs"]:
                    g["_srcs"][key].append(("S", W_SMARKETS, probs))
                    from_sm += 1
        else:
            m_ = {}
            for (mk, line), e in sg["m"].items():
                key = f"{mk}|" if line is None else f"{mk}|{line:g}"
                m_[key] = {s: [round(p, 5), e["refs"][s]] for s, p in e["probs"].items()}
                m_[key]["_l"] = None
                m_[key]["_src"] = "S"
            added.append({"s": sg["s"], "h": sg["h"], "a": sg["a"], "t": sg["t"], "lg": sg["lg"], "m": m_, "p": []})

    from_ka = 0
    ka_best = {}  # (id zápasu, klíč) -> (skóre, g, probs): nejvýš jeden zdroj Kalshi na trh
    for ke in ka_events:
        names = list(ke["outcomes"])
        teams = [n for n in names if n.lower() not in ("tie", "draw")]
        if len(teams) != 2:
            continue
        best = None
        for g in games:
            if g["s"] != ke["sport"] or not (ke["day_ts"] - 12 * 3600 <= g["t"] <= ke["day_ts"] + 36 * 3600):
                continue
            if not _ka_league_ok(ke.get("series") or ke.get("event", ""), g.get("lg", "")):
                continue
            s1 = (name_similarity(teams[0], g["h"]) + name_similarity(teams[1], g["a"])) / 2
            s2 = (name_similarity(teams[0], g["a"]) + name_similarity(teams[1], g["h"])) / 2
            sc = max(s1, s2)
            if sc >= 0.62 and (best is None or sc > best[0]):
                best = (sc, g, s2 > s1)
        if not best:
            continue
        g, swapped = best[1], best[2]
        sel_of = {teams[0]: "away" if swapped else "home", teams[1]: "home" if swapped else "away"}
        probs = {}
        for n, (p, _) in ke["outcomes"].items():
            probs["draw" if n.lower() in ("tie", "draw") else sel_of[n]] = p
        key = "ml3|" if "draw" in probs else "ml2|"
        if key in g["_srcs"] and set(probs) == set(g["_srcs"][key][0][2]):
            bk = (id(g), key)
            if bk not in ka_best or best[0] > ka_best[bk][0]:
                ka_best[bk] = (best[0], g, key, probs)
    for _, g, key, probs in ka_best.values():
        g["_srcs"][key].append(("K", W_KALSHI, probs))
        from_ka += 1

    multi = dropped = 0
    for g in games:
        for key, srcs in g.pop("_srcs").items():
            pin = srcs[0][2]
            if (g["m"][key].get("_l") or 0) >= MAX_DEV_MIN_LIMIT:
                keep = [srcs[0]]
                for src in srcs[1:]:
                    if max(abs(src[2][s] - pin[s]) for s in pin) > MAX_DEV:
                        dropped += 1
                    else:
                        keep.append(src)
                srcs = keep
            if len(srcs) < 2:
                g["m"][key]["_src"] = "P"
                continue
            multi += 1
            tw = sum(w for _, w, _ in srcs)
            e = g["m"][key]
            for s in [k for k in e if not k.startswith("_")]:
                e[s][0] = round(sum(w * pr[s] for _, w, pr in srcs) / tw, 5)
            e["_src"] = "+".join(n for n, _, _ in srcs)
    log.append(f"sloučení: Smarkets doplnil {from_sm} trhů, Kalshi {from_ka}, víc zdrojů má {multi} trhů, "
               f"zahozeno pro odchylku od Pinnacle {dropped}, "
               f"jen Smarkets {len(added)} zápasů")
    return games + added


# ---------------------------------------------------------------- Kalshi: body hráčů NBA
# Série KXNBAPTSPROT (při nenastoupení hráče se pozice vrací – stejně jako Tipsport) a KXNBAPTS.
# Trh "Jméno Příjmení: 20+" = více než 19.5 bodu. Kalshi bere jen ~50 hráčů a likvidita kolísá -> jen úzké rozpětí.
NBA_ABBR = {
    "ATL": "Atlanta Hawks", "BOS": "Boston Celtics", "BKN": "Brooklyn Nets", "CHA": "Charlotte Hornets",
    "CHI": "Chicago Bulls", "CLE": "Cleveland Cavaliers", "DAL": "Dallas Mavericks", "DEN": "Denver Nuggets",
    "DET": "Detroit Pistons", "GSW": "Golden State Warriors", "GS": "Golden State Warriors", "HOU": "Houston Rockets",
    "IND": "Indiana Pacers", "LAC": "Los Angeles Clippers", "LAL": "Los Angeles Lakers", "MEM": "Memphis Grizzlies",
    "MIA": "Miami Heat", "MIL": "Milwaukee Bucks", "MIN": "Minnesota Timberwolves", "NOP": "New Orleans Pelicans",
    "NO": "New Orleans Pelicans", "NYK": "New York Knicks", "NY": "New York Knicks", "OKC": "Oklahoma City Thunder",
    "ORL": "Orlando Magic", "PHI": "Philadelphia 76ers", "PHX": "Phoenix Suns", "POR": "Portland Trail Blazers",
    "SAC": "Sacramento Kings", "SAS": "San Antonio Spurs", "SA": "San Antonio Spurs", "TOR": "Toronto Raptors",
    "UTA": "Utah Jazz", "UTAH": "Utah Jazz", "WAS": "Washington Wizards", "WSH": "Washington Wizards",
}
KA_PP_SERIES = ("KXNBAPTSPROT", "KXNBAPTS")  # pořadí = přednost
KA_PP_MAX_SPREAD = 0.04
KA_PP_RE = re.compile(r"^\s*(.+?):\s*(\d+)\+\s*$")


def _nba_teams(event_ticker: str):
    """'KXNBAPTS-26NOV11WASIND' -> ('Washington Wizards', 'Indiana Pacers') nebo None."""
    m = re.search(r"-\d{2}[A-Z]{3}\d{2}([A-Z]+)$", event_ticker)
    if not m:
        return None
    s = m.group(1)
    for i in range(2, len(s) - 1):
        a, b = s[:i], s[i:]
        if a in NBA_ABBR and b in NBA_ABBR:
            return NBA_ABBR[a], NBA_ABBR[b]
    return None


def parse_kalshi_pp(markets: list[dict], series: str) -> list[dict]:
    out = []
    for m in markets:
        mm = KA_PP_RE.match(m.get("yes_sub_title") or "")
        teams = _nba_teams(m.get("event_ticker") or "")
        day = _ka_date(m.get("event_ticker") or "")
        if not mm or not teams or day is None:
            continue
        try:
            bid, ask = float(m.get("yes_bid_dollars") or 0), float(m.get("yes_ask_dollars") or 0)
        except ValueError:
            continue
        if bid <= 0 or ask <= 0 or ask - bid > KA_PP_MAX_SPREAD:
            continue
        mid = (bid + ask) / 2
        if not 0.04 <= mid <= 0.96:
            continue
        out.append({"series": series, "teams": teams, "day_ts": day, "player": mm.group(1).strip(),
                    "line": int(mm.group(2)) - 0.5, "p_over": mid, "spread": ask - bid, "ticker": m["ticker"]})
    return out


def kalshi_player_points(client: Client | None = None, log: list | None = None) -> list[dict]:
    c = client or Client({"Accept": "application/json"})
    log = log if log is not None else []
    best = {}
    for st in KA_PP_SERIES:
        mks, cursor = [], None
        for _ in range(8):
            url = f"{KA}/markets?status=open&limit=1000&series_ticker={st}" + (f"&cursor={cursor}" if cursor else "")
            try:
                j = c.get_json(url)
            except Exception as e:
                log.append(f"kalshi body hráčů {st}: {str(e)[:60]}")
                break
            mks += j.get("markets", [])
            cursor = j.get("cursor")
            if not cursor:
                break
        got = parse_kalshi_pp(mks, st)
        for p in got:
            k = (p["teams"], p["day_ts"], p["player"].lower(), p["line"])
            best.setdefault(k, p)  # PROT má přednost (je v pořadí první)
        log.append(f"kalshi body hráčů {st}: {len(mks)} trhů, likvidních {len(got)}")
    return list(best.values())


def merge_player_points(games: list[dict], kprops: list[dict], log: list) -> None:
    """Doplní body hráčů NBA z Kalshi tam, kde Pinnacle danou linii nemá (zdroj "K").
    Kde ji má, Kalshi se nepřidá, jen se změří shoda (log) – podle ní se pozná, jak moc Kalshi věřit."""
    added = same = 0
    devs = []
    for kp in kprops:
        cand = [g for g in games if g["s"] == "basketbal" and (g.get("lg") or "").upper().startswith("NBA")
                and kp["day_ts"] - 12 * 3600 <= g["t"] <= kp["day_ts"] + 36 * 3600
                and {g["h"], g["a"]} == set(kp["teams"])]
        if len(cand) != 1:
            continue
        g = cand[0]
        pin = [pr for pr in g["p"] if pr["k"] == "player_points" and pr.get("src", "P") == "P"
               and name_similarity(kp["player"], pr["pl"]) >= 0.85]
        exact = [pr for pr in pin if pr["l"] is not None and abs(pr["l"] - kp["line"]) < 1e-9]
        if exact:
            same += 1
            devs.append(kp["p_over"] - exact[0]["o"]["over"][0])
            continue
        if any(pr.get("src") == "K" and name_similarity(kp["player"], pr["pl"]) >= 0.85 and abs(pr["l"] - kp["line"]) < 1e-9
               for pr in g["p"]):
            continue
        ref = f"k:{kp['ticker']}"
        g["p"].append({"k": "player_points", "pl": kp["player"], "l": kp["line"], "lim": None, "src": "K",
                       "o": {"over": [round(kp["p_over"], 4), ref + ":yes"], "under": [round(1 - kp["p_over"], 4), ref + ":no"]}})
        added += 1
    md = sum(abs(d) for d in devs) / len(devs) * 100 if devs else 0
    bias = sum(devs) / len(devs) * 100 if devs else 0
    log.append(f"kalshi body hráčů: přidáno {added}, shodná linie s Pinnacle {same} "
               f"(průměrná odchylka {md:.1f} pb, posun {bias:+.1f} pb)")


# ---------------------------------------------------------------- Kalshi: kanadské body a góly hráčů NHL
# Trh "Jméno Příjmení: 1+" = aspoň 1 bod (více než 0.5) / aspoň 1 gól (= dá gól). Pinnacle NHL props bez přihlášení
# skoro nevypisuje (30. 11. 2026: 8 střelců, 0 bodů), Kalshi je jediný zdroj -> ve skeneru zdroj "K" (práh 6 %, ⅛ Kelly).
NHL_ABBR = {
    "ANA": "Anaheim Ducks", "BOS": "Boston Bruins", "BUF": "Buffalo Sabres", "CGY": "Calgary Flames",
    "CAR": "Carolina Hurricanes", "CHI": "Chicago Blackhawks", "COL": "Colorado Avalanche", "CBJ": "Columbus Blue Jackets",
    "DAL": "Dallas Stars", "DET": "Detroit Red Wings", "EDM": "Edmonton Oilers", "FLA": "Florida Panthers",
    "LA": "Los Angeles Kings", "LAK": "Los Angeles Kings", "MIN": "Minnesota Wild", "MTL": "Montreal Canadiens",
    "NSH": "Nashville Predators", "NJ": "New Jersey Devils", "NJD": "New Jersey Devils", "NYI": "New York Islanders",
    "NYR": "New York Rangers", "OTT": "Ottawa Senators", "PHI": "Philadelphia Flyers", "PIT": "Pittsburgh Penguins",
    "SJ": "San Jose Sharks", "SJS": "San Jose Sharks", "SEA": "Seattle Kraken", "STL": "St. Louis Blues",
    "TB": "Tampa Bay Lightning", "TBL": "Tampa Bay Lightning", "TOR": "Toronto Maple Leafs", "UTA": "Utah Mammoth",
    "UTAH": "Utah Mammoth", "VAN": "Vancouver Canucks", "VGK": "Vegas Golden Knights", "WSH": "Washington Capitals",
    "WAS": "Washington Capitals", "WPG": "Winnipeg Jets",
}
# (série, druh); neexistující série jen zapíše do logu 0 trhů
KA_NHL_SERIES = (("KXNHLPTS", "player_points"), ("KXNHLPOINTS", "player_points"),
                 ("KXNHLGOAL", "scorer"), ("KXNHLGOALS", "scorer"))


def _teams(event_ticker: str, abbr: dict):
    m = re.search(r"-\d{2}[A-Z]{3}\d{2}([A-Z]+)$", event_ticker)
    if not m:
        return None
    s = m.group(1)
    for i in range(2, len(s) - 1):
        a, b = s[:i], s[i:]
        if a in abbr and b in abbr:
            return abbr[a], abbr[b]
    return None


def parse_kalshi_nhl(markets: list[dict], series: str, kind: str) -> list[dict]:
    out = []
    for m in markets:
        mm = KA_PP_RE.match(m.get("yes_sub_title") or "")
        teams = _teams(m.get("event_ticker") or "", NHL_ABBR)
        day = _ka_date(m.get("event_ticker") or "")
        if not mm or not teams or day is None:
            continue
        n = int(mm.group(2))
        if kind == "scorer" and n != 1:
            continue  # jen "dá gól" (1+)
        try:
            bid, ask = float(m.get("yes_bid_dollars") or 0), float(m.get("yes_ask_dollars") or 0)
        except ValueError:
            continue
        if bid <= 0 or ask <= 0 or ask - bid > KA_PP_MAX_SPREAD:
            continue
        mid = (bid + ask) / 2
        if not 0.04 <= mid <= 0.96:
            continue
        out.append({"series": series, "kind": kind, "teams": teams, "day_ts": day, "player": mm.group(1).strip(),
                    "line": None if kind == "scorer" else n - 0.5, "p": mid, "ticker": m["ticker"]})
    return out


def kalshi_nhl_props(client: Client | None = None, log: list | None = None) -> list[dict]:
    c = client or Client({"Accept": "application/json"})
    log = log if log is not None else []
    out, seen = [], set()
    for st, kind in KA_NHL_SERIES:
        mks, cursor = [], None
        for _ in range(8):
            url = f"{KA}/markets?status=open&limit=1000&series_ticker={st}" + (f"&cursor={cursor}" if cursor else "")
            try:
                j = c.get_json(url)
            except Exception as e:
                log.append(f"kalshi NHL {st}: {str(e)[:60]}")
                break
            mks += j.get("markets", [])
            cursor = j.get("cursor")
            if not cursor:
                break
        got = parse_kalshi_nhl(mks, st, kind)
        for p in got:
            k = (p["kind"], p["teams"], p["day_ts"], p["player"].lower(), p["line"])
            if k not in seen:
                seen.add(k)
                out.append(p)
        log.append(f"kalshi NHL {st}: {len(mks)} trhů, likvidních {len(got)}")
    return out


def merge_nhl_props(games: list[dict], kprops: list[dict], log: list) -> None:
    """Doplní kanadské body a góly hráčů NHL z Kalshi (zdroj "K"), kde je Pinnacle nemá."""
    added = 0
    for kp in kprops:
        cand = []
        for g in games:
            if g["s"] != "hokej" or not (g.get("lg") or "").upper().startswith("NHL"):
                continue
            if not kp["day_ts"] - 12 * 3600 <= g["t"] <= kp["day_ts"] + 36 * 3600:
                continue
            a, b = kp["teams"]
            for x, y in ((g["h"], g["a"]), (g["a"], g["h"])):  # Kalshi i Pinnacle mohou mít jiné pořadí
                s1, s2 = name_similarity(a, x), name_similarity(b, y)
                if (s1 + s2) / 2 >= 0.75 and min(s1, s2) >= 0.5:
                    cand.append(g)
                    break
        if len(cand) != 1:
            continue
        g = cand[0]
        if any(pr["k"] == kp["kind"] and name_similarity(kp["player"], pr["pl"]) >= 0.85
               and (pr.get("l") is None or kp["line"] is None or abs(pr["l"] - kp["line"]) < 1e-9) for pr in g["p"]):
            continue  # Pinnacle (nebo už Kalshi) má stejný trh
        ref = f"k:{kp['ticker']}"
        yes, no = ("yes", "no") if kp["kind"] == "scorer" else ("over", "under")
        g["p"].append({"k": kp["kind"], "pl": kp["player"], "l": kp["line"], "lim": None, "src": "K",
                       "o": {yes: [round(kp["p"], 4), ref + ":yes"], no: [round(1 - kp["p"], 4), ref + ":no"]}})
        added += 1
    log.append(f"kalshi NHL: přidáno {added} trhů hráčů")
