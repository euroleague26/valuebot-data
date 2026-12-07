"""Kurzy Pinnacle z jejich veřejného "guest" API (bez klíče, bez účtu).

Endpointy (stejné, jaké používá web pinnacle.com pro nepřihlášené):
  /0.1/sports                      seznam sportů
  /0.1/sports/{id}/matchups        zápasy + speciály (props, outrighty)
  /0.1/sports/{id}/markets/straight kurzy (americký formát)
CDN je kešuje cca 15 minut.
"""
from __future__ import annotations

import json
import os
import re
from datetime import datetime

from .http import Client
from .matching import name_similarity
from .pricing import devig_power, overround

BASE = "https://guest.api.arcadia.pinnacle.com/0.1"
DATA = os.path.join(os.path.dirname(__file__), "..", "data")


def american_to_decimal(p) -> float | None:
    try:
        p = float(p)
    except (TypeError, ValueError):
        return None
    if p >= 100:
        return 1 + p / 100
    if p <= -100:
        return 1 + 100 / abs(p)
    return None


def _ts(s) -> float | None:
    if not s:
        return None
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


class PinnacleGuest:
    def __init__(self, client: Client | None = None):
        self.client = client or Client({
            "Accept": "application/json",
            "Referer": "https://www.pinnacle.com/",
            "Origin": "https://www.pinnacle.com",
        })

    def sports(self) -> list[dict]:
        return self.client.get_json(f"{BASE}/sports")

    def sport_data(self, sport_id: int) -> tuple[list, list]:
        matchups = self.client.get_json(f"{BASE}/sports/{sport_id}/matchups?withSpecials=true")
        markets = self.client.get_json(f"{BASE}/sports/{sport_id}/markets/straight?primaryOnly=false&withSpecials=true")
        return matchups or [], markets or []


def find_sport_id(sports: list[dict], wanted: str) -> int | None:
    wanted = wanted.lower()
    for s in sports:
        if str(s.get("name", "")).lower() == wanted:
            return s.get("id")
    for s in sports:
        if wanted in str(s.get("name", "")).lower():
            return s.get("id")
    return None


class Snapshot:
    """Všechny férové pravděpodobnosti z jednoho stažení.

    games:     hlavní zápasy {id, sport, league, home, away, start_ts, fair, props}
    outrights: závody/turnaje {id, sport, desc, start_ts, runners{name: ref}}
    index:     ref -> férová pravděpodobnost (pro CLV)
    """

    def __init__(self):
        self.games: list[dict] = []
        self.outrights: list[dict] = []
        self.index: dict[str, float] = {}
        self.special_samples: list = []

    def _put(self, ref: str, p: float):
        self.index[ref] = p


def _limit(row) -> float | None:
    for lim in row.get("limits") or []:
        if lim.get("type") == "maxRiskStake" and lim.get("amount") is not None:
            return float(lim["amount"])
    return None


def _prices(row) -> list[dict]:
    out = []
    for pr in row.get("prices") or []:
        dec = american_to_decimal(pr.get("price"))
        if dec:
            out.append({**pr, "dec": dec})
    return out


_PLAYER_SUFFIX = re.compile(r"\s*\((.*?)\)\s*$")


def classify_special(desc: str, names: list[str]):
    """Rozpozná typ speciálu podle popisu. Vrací (kind, player) nebo None.

    kind: 'scorer' (dá gól ano/ne), 'player_points' (body hráče over/under)
    """
    d = (desc or "").strip()
    low = d.lower()
    lnames = {n.lower() for n in names}
    if any(x in low for x in ("first", "last", "2+", "two or more", "hat", "1st", "2nd", "half", "period")):
        return None
    m = re.match(r"^(.*?)\s+(?:to score|anytime goal(?:scorer)?|to score a goal)\b", d, re.I)
    if m and lnames <= {"yes", "no"}:
        return "scorer", m.group(1).strip()
    sfx = _PLAYER_SUFFIX.search(d)
    if sfx:
        stat = sfx.group(1).lower()
        player = _PLAYER_SUFFIX.sub("", d).strip()
        if stat in ("goals",) and lnames <= {"over", "under"}:
            return "scorer_ou", player
        if stat in ("points", "pts") and lnames <= {"over", "under"}:
            return "player_points", player
        if stat in ("assists", "ast") and lnames <= {"over", "under"}:
            return "player_assists", player
        if stat in ("rebounds", "reb", "rebs") and lnames <= {"over", "under"}:
            return "player_rebounds", player
    m = re.match(r"^(.*?)\s+total points\b", d, re.I)
    if m and lnames <= {"over", "under"}:
        return "player_points", m.group(1).strip()
    m = re.match(r"^(.*?)\s+total assists\b", d, re.I)
    if m and lnames <= {"over", "under"}:
        return "player_assists", m.group(1).strip()
    m = re.match(r"^(.*?)\s+total rebounds\b", d, re.I)
    if m and lnames <= {"over", "under"}:
        return "player_rebounds", m.group(1).strip()
    # NHL: "Matt Coronato Total Goals" over/under 0.5 = dá gól ano/ne (jiné linie se zahodí)
    m = re.match(r"^(.*?)\s+total goals\b", d, re.I)
    if m and lnames <= {"over", "under"}:
        return "scorer_ou", m.group(1).strip()
    return None


# dceřiné zápasy Pinnacle podle jednotek: rohy ve fotbale, gamy v tenisu
CHILD_PREFIX = {"corners": "c_", "games": "g_"}


def skey(prefix: str, market: str, period, line) -> str:
    """Klíč trhu sdílený se skenerem: 'ml3|', 'total|2.5', 'tth@1|0.5', 'c_total|9.5'."""
    per = f"@{period}" if period else ""
    return f"{prefix}{market}{per}|" + ("" if line is None else f"{float(line):g}")


def _entries(rows: list, mid, prefix: str, snap) -> dict:
    """Všechny trhy zápasu (všechna období, alternativní linie, góly týmů) -> férové pravděpodobnosti."""
    out = {}
    for r in rows:
        period = r.get("period")
        if period is None:
            continue
        pr = {p.get("designation"): p for p in _prices(r)}
        t = r.get("type")
        try:
            if t == "moneyline" and "home" in pr and "away" in pr:
                sels = ["home", "draw", "away"] if "draw" in pr else ["home", "away"]
                mk, line = ("ml3" if "draw" in pr else "ml2"), None
            elif t in ("total", "team_total") and "over" in pr and "under" in pr:
                if pr["over"].get("points") != pr["under"].get("points"):
                    continue
                sels, line = ["over", "under"], float(pr["over"]["points"])
                mk = "total" if t == "total" else ("tth" if r.get("side") == "home" else "tta")
                if t == "team_total" and r.get("side") not in ("home", "away"):
                    continue
            elif t == "spread" and "home" in pr and "away" in pr:
                hp = pr["home"].get("points")
                if hp is None or abs(float(hp) + float(pr["away"].get("points", 0))) > 1e-9:
                    continue
                sels, mk, line = ["home", "away"], "spread", float(hp)
            else:
                continue
            odds = [pr[x]["dec"] for x in sels]
            probs = devig_power(odds)
        except (ValueError, TypeError, KeyError):
            continue
        key = skey(prefix, mk, period, line)
        legacy = not prefix and not period and mk in ("ml2", "ml3", "total", "spread")
        refs = {}
        for x, pp in zip(sels, probs):
            ref = f"m:{mid}:{mk}:{line}:{x}" if legacy else f"m:{mid}:{key}:{x}"
            refs[x] = ref
            snap._put(ref, pp)
        out[key] = {"probs": dict(zip(sels, probs)), "refs": refs, "margin": overround(odds), "limit": _limit(r)}
    return out


def build_snapshot(per_sport: dict[str, tuple[list, list]]) -> Snapshot:
    """per_sport: sport_key -> (matchups, markets)."""
    snap = Snapshot()
    for sport_key, (matchups, markets) in per_sport.items():
        by_id = {m.get("id"): m for m in matchups if m.get("id") is not None}
        rows_by_matchup: dict = {}
        for r in markets:
            if r.get("status") not in (None, "open"):
                continue
            rows_by_matchup.setdefault(r.get("matchupId"), []).append(r)

        games: dict = {}
        for m in matchups:
            if m.get("type") != "matchup" or m.get("parentId") is not None or m.get("isLive"):
                continue
            parts = m.get("participants") or []
            home = next((p.get("name") for p in parts if p.get("alignment") == "home"), None)
            away = next((p.get("name") for p in parts if p.get("alignment") == "away"), None)
            ts = _ts(m.get("startTime"))
            if not home or not away or ts is None:
                continue
            g = {"id": m["id"], "sport": sport_key, "league": (m.get("league") or {}).get("name", ""),
                 "home": home, "away": away, "start_ts": ts, "fair": {}, "props": []}
            games[m["id"]] = g
            g["fair"].update(_entries(rows_by_matchup.get(m["id"], []), m["id"], "", snap))

        # dceřiné zápasy Pinnacle: rohy (units "Corners") -> trhy s předponou c_
        for m in matchups:
            pre = CHILD_PREFIX.get(str(m.get("units") or "").lower())
            if pre and m.get("type") == "matchup" and m.get("parentId") in games:
                games[m["parentId"]]["fair"].update(_entries(rows_by_matchup.get(m["id"], []), m["id"], pre, snap))

        # speciály: props (s rodičovským zápasem) a outrighty (bez)
        for m in matchups:
            if m.get("type") != "special":
                continue
            sp = m.get("special") or {}
            desc = sp.get("description") or ""
            parts = m.get("participants") or []
            pid_name = {p.get("id"): p.get("name") for p in parts}
            rows = rows_by_matchup.get(m.get("id"), [])
            if sum(1 for x in snap.special_samples if x["sport"] == sport_key) < 12:
                snap.special_samples.append({"sport": sport_key, "matchup": m, "markets": rows[:3]})
            prices = []
            plimit = None
            for r in rows:
                if r.get("period", 0) != 0:
                    continue
                plimit = _limit(r) if plimit is None else plimit
                for p in _prices(r):
                    name = pid_name.get(p.get("participantId"))
                    if name:
                        prices.append((p.get("participantId"), name, p["dec"], p.get("points")))
            if len(prices) < 2:
                continue
            parent = games.get(m.get("parentId"))
            cls = classify_special(desc, [n for _, n, _, _ in prices]) if parent else None
            if parent and not cls and len(prices) < 3:
                continue
            if cls:
                kind, player = cls
                try:
                    probs = devig_power([d for _, _, d, _ in prices])
                except ValueError:
                    continue
                sel_map = {"yes": "yes", "no": "no", "over": "over", "under": "under"}
                prop = {"kind": "scorer" if kind.startswith("scorer") else kind, "player": player,
                        "line": None, "probs": {}, "refs": {}, "limit": plimit}
                for (pid, name, dec, pts), p in zip(prices, probs):
                    sel = sel_map.get(name.lower())
                    if kind == "scorer_ou":
                        if pts is None or abs(float(pts) - 0.5) > 1e-9:
                            prop = None
                            break
                        sel = {"over": "yes", "under": "no"}.get(sel)
                    if kind in ("player_points", "player_assists", "player_rebounds") and pts is not None:
                        prop["line"] = float(pts)
                    if sel:
                        ref = f"p:{m['id']}:{pid}"
                        prop["probs"][sel] = p
                        prop["refs"][sel] = ref
                        snap._put(ref, p)
                if prop and len(prop["probs"]) == 2:
                    parent["props"].append(prop)
            elif len(prices) >= 3:
                # outright (vítěz závodu/turnaje): devig přes celé pole
                odds = [d for _, _, d, _ in prices]
                if sum(1 / o for o in odds) <= 1.0:
                    continue  # neúplné pole -> nelze férově odečíst marži
                try:
                    probs = devig_power(odds)
                except ValueError:
                    continue
                runners = {}
                for (pid, name, dec, _), p in zip(prices, probs):
                    ref = f"o:{m['id']}:{pid}"
                    runners[name] = ref
                    snap._put(ref, p)
                start = _ts(m.get("startTime")) or (parent or {}).get("start_ts")
                snap.outrights.append({"id": m["id"], "sport": sport_key, "desc": desc,
                                       "start_ts": start, "runners": runners})
        snap.games.extend(games.values())
    return snap


def save_samples(snap: Snapshot):
    """Uloží ukázku speciálů pro ladění párování props."""
    os.makedirs(DATA, exist_ok=True)
    with open(os.path.join(DATA, "pinnacle_specials_sample.json"), "w", encoding="utf-8") as f:
        json.dump(snap.special_samples, f, ensure_ascii=False, indent=1)


def lookup_main(game: dict, market: str, line, selection: str, swapped: bool):
    flip = {"home": "away", "away": "home"}
    sel = flip.get(selection, selection) if swapped else selection
    if market == "spread" and swapped:
        line = -line
    entry = game["fair"].get((market, line if market in ("total", "spread") else None))
    if not entry or sel not in entry["probs"]:
        return None
    return entry["probs"][sel], entry["refs"][sel], entry["margin"]


def lookup_prop(game: dict, kind: str, player: str, line, selection: str, min_sim: float = 0.85):
    best, second = None, 0.0
    for pr in game["props"]:
        if pr["kind"] != kind:
            continue
        if kind in ("player_points", "player_assists", "player_rebounds") and (pr["line"] is None or line is None or abs(pr["line"] - line) > 1e-9):
            continue
        s = name_similarity(player, pr["player"])
        if best is None or s > best[0]:
            second = best[0] if best else second
            best = (s, pr)
        elif s > second:
            second = s
    if not best or best[0] < min_sim or best[0] - second < 0.05:
        return None
    pr = best[1]
    if selection not in pr["probs"]:
        return None
    return pr["probs"][selection], pr["refs"][selection], pr["player"]
