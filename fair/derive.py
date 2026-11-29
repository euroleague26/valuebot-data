"""Parametry odvozených trhů z férových kurzů Pinnacle (fair.json -> game["d"]).

Pinnacle vypisuje jen některé linie a části zápasu. Tipsport má často jinou linii, týmové góly
nebo 2./3. třetinu a čtvrtiny, které Pinnacle nemá. Z trhů, které Pinnacle má, se tu odhadnou
parametry rozdělení skóre; skener z nich v prohlížeči dopočítá férový kurz libovolné linie
(fair/dmath.py, scan.js). Přímé kurzy Pinnacle mají vždy přednost.

  hokej:     Poisson na základní dobu (1X2 + góly), prodloužení +1 gól, třetiny podle podílu gólů
  fotbal:    Poisson na zápas a 1. poločas (týmové góly, ostatní linie)
  basketbal: normální rozdělení součtu a rozdílu (zápas, 1. poločas, 1.–3. čtvrtina)
"""
from __future__ import annotations

import math

from . import dmath, model

# podíl gólů základní doby po třetinách (NHL i Evropa zhruba stejně, 3. třetina vč. prázdných branek)
HOCKEY_SHARE = (0.30, 0.34, 0.36)
# prázdná branka: 20 % výher o 1 gól v základní době skončí o 2 (kalibrace na handicapech Pinnacle, listopad 2026:
# chyba handicapů −1.5/−2 klesla z 3.3 na 2.0 pb, týmové góly z 1.3 na 1.1 pb)
HOCKEY_EN = 0.2
# výchozí směrodatné odchylky basketu: sd ≈ k * sqrt(očekávaný součet) (kalibrace na alternativních linií NBA)
BASKET_K_TOTAL = 1.2
BASKET_K_MARGIN = 0.85
OT_SHARE = 0.0057  # očekávané body z prodloužení jako podíl součtu (≈ 6 % zápasů × ~22 bodů v NBA)


def _r(x):
    return round(x, 4)


def _gid(m: dict):
    for e in m.values():
        for s, v in e.items():
            if not s.startswith("_") and isinstance(v, list) and str(v[1]).startswith("m:"):
                return str(v[1]).split(":")[1]
    return None


def _lines(m: dict, mk: str, tag: str, sel: str):
    """[(linie, p výběru, limit)] pro trh mk ve části tag, např. ('total', '@6', 'over')."""
    pre = f"{mk}{tag}|"
    out = []
    for k, e in m.items():
        if k.startswith(pre) and k != pre and sel in e:
            try:
                L = float(k[len(pre):])
                if abs(2 * L - round(2 * L)) < 1e-9:  # bez čtvrtinových (dělených) linií
                    out.append((L, e[sel][0], e.get("_l")))
            except ValueError:
                pass
    return sorted(out)


def _balanced(pts):
    return min(pts, key=lambda x: abs(x[1] - 0.5)) if pts else None


def _lim(*xs):
    xs = [x for x in xs if x is not None]
    return min(xs) if xs else None


# ---------- Poisson (hokej, fotbal) ----------

def _fit_p(ph: float, pd: float, pa: float, L: float, p_over: float, e: float = 0.0):
    """Parametry matice (vč. prázdné branky e) kalibrované na 1X2 a jednu linii gólů."""
    if not e:
        lh, la, w = model.score_params(ph, pd, pa, L, p_over)
        return {"t": "P", "lh": lh, "la": la, "w": w, "e": 0.0, "q": None}
    target = ph / (ph + pa)
    N = model.MAXG + 1

    def build(mu):
        def ratio(dd):
            mx = model._matrix((mu + dd) / 2, (mu - dd) / 2)
            h = sum(mx[i][j] for i in range(N) for j in range(N) if i > j)
            a = sum(mx[i][j] for i in range(N) for j in range(N) if i < j)
            return h / (h + a)
        dd = model._bisect(ratio, -mu * 0.98, mu * 0.98, target, it=40)
        lh, la = (mu + dd) / 2, (mu - dd) / 2
        mx = model._matrix(lh, la)
        tot = sum(map(sum, mx))
        h = sum(mx[i][j] for i in range(N) for j in range(N) if i > j) / tot
        dr = sum(mx[i][i] for i in range(N)) / tot
        return {"t": "P", "lh": lh, "la": la, "w": [ph / h, pd / dr, pa / (1 - h - dr)], "e": e, "q": None}

    mu = model._bisect(lambda x: dmath.prob(build(x), "total", L, "over"), 0.1, 12.0, p_over, it=40)
    return build(mu)


def _poisson(m: dict, ml_key: str, tag: str, e: float = 0.0):
    e3 = m.get(ml_key)
    tot = _balanced(_lines(m, "total", tag, "over"))
    if not e3 or not tot or not all(s in e3 for s in ("home", "draw", "away")):
        return None
    try:
        par = _fit_p(e3["home"][0], e3["draw"][0], e3["away"][0], tot[0], tot[1], e)
    except (ZeroDivisionError, ValueError, OverflowError):
        return None
    if not (0.05 < par["lh"] < 9 and 0.05 < par["la"] < 9):
        return None
    return {"t": "P", "lh": _r(par["lh"]), "la": _r(par["la"]), "w": [_r(x) for x in par["w"]], "e": _r(e), "q": None,
            "l": _lim(e3.get("_l"), tot[2])}


def _period_share(reg: dict, tot1):
    """Podíl gólů 1. třetiny dopasovaný na linii Pinnacle (jinak výchozí)."""
    if not tot1:
        return HOCKEY_SHARE[0]
    L, p = tot1[0], tot1[1]
    lo, hi = 0.15, 0.5
    for _ in range(50):
        s = (lo + hi) / 2
        par = {"t": "P", "lh": reg["lh"] * s, "la": reg["la"] * s, "w": [1, 1, 1], "q": None}
        if dmath.prob(par, "total", L, "over") < p:
            lo = s
        else:
            hi = s
    return (lo + hi) / 2


def hockey(m: dict) -> dict:
    reg = _poisson(m, "ml3@6|", "@6", HOCKEY_EN)
    if not reg:
        return {}
    out = {"@6": reg}
    # celý zápas vč. prodloužení: remíza v základní době = +1 gól vítězi (nájezdy se počítají jako gól)
    e2 = m.get("ml2|")
    q = 0.5
    if e2 and "home" in e2:
        ph_reg = dmath.prob(reg, "ml3", None, "home")
        pd_reg = dmath.prob(reg, "ml3", None, "draw")
        if pd_reg > 0.05:
            q = min(0.8, max(0.2, (e2["home"][0] - ph_reg) / pd_reg))
    out[""] = {**reg, "q": _r(q), "l": _lim(reg["l"], (e2 or {}).get("_l"))}
    # třetiny: plná kalibrace, když Pinnacle má výsledek i góly třetiny; jinak podíl gólů základní doby
    s1 = _period_share(reg, _balanced(_lines(m, "total", "@1", "over")))
    rest = (1 - s1) / (HOCKEY_SHARE[1] + HOCKEY_SHARE[2])
    for n, s in ((1, s1), (2, HOCKEY_SHARE[1] * rest), (3, HOCKEY_SHARE[2] * rest)):
        tag = f"@{n}"
        hw, hd = m.get(f"spread{tag}|-0.5"), m.get(f"spread{tag}|0.5")
        full = None
        if hw and hd and "home" in hw and "home" in hd:
            ph, pnl = hw["home"][0], hd["home"][0]  # výhra domácích, domácí neprohrají
            m3 = {"home": [ph], "draw": [max(0.02, pnl - ph)], "away": [max(0.02, 1 - pnl)]}
            full = _poisson({**m, f"ml3{tag}|": m3}, f"ml3{tag}|", tag)
            if full:
                full["l"] = _lim(hw.get("_l"), full["l"])
        out[tag] = full or {"t": "P", "lh": _r(reg["lh"] * s), "la": _r(reg["la"] * s), "w": [1, 1, 1], "q": None,
                            "l": reg["l"]}
    return out


def football(m: dict) -> dict:
    out = {}
    for tag in ("", "@1"):
        par = _poisson(m, f"ml3{tag}|", tag)
        if par:
            out[tag] = par
    return out


# ---------- normální rozdělení (basket) ----------

def _probit(p: float) -> float:
    lo, hi = -8.0, 8.0
    for _ in range(80):
        mid = (lo + hi) / 2
        if dmath.ncdf(mid) < p:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def fit_normal(pts, sd0: float):
    """pts [(práh, P(X > práh))] -> (mu, sd). Linie v rozpětí aspoň 3 body -> sd z regrese (v mezích 0.6–1.6 × sd0)."""
    pts = [(x, min(0.995, max(0.005, p))) for x, p in pts]
    if not pts:
        return None
    zs = [(x, _probit(1 - p)) for x, p in pts]  # z = (x - mu) / sd
    sd = sd0
    xs = [x for x, _ in zs]
    if len(zs) >= 2 and max(xs) - min(xs) >= 3:
        mx = sum(xs) / len(xs)
        mz = sum(z for _, z in zs) / len(zs)
        sxx = sum((x - mx) ** 2 for x in xs)
        sxz = sum((x - mx) * (z - mz) for x, z in zs)
        if sxz > 0:
            sd = min(1.6 * sd0, max(0.6 * sd0, sxx / sxz))
    # mu váženě: linie blízko 50 % jsou nejpřesnější
    ws = [math.exp(-(z ** 2)) for _, z in zs]
    mu = sum(w * (x - sd * z) for (x, z), w in zip(zs, ws)) / sum(ws)
    return mu, sd


def _basket_part(m: dict, tag: str):
    tl = _lines(m, "total", tag, "over")
    sl = _lines(m, "spread", tag, "home")
    if not tl or not sl:
        return None
    mt0 = _balanced(tl)[0]
    T = fit_normal([(L, p) for L, p, _ in tl], BASKET_K_TOTAL * math.sqrt(mt0))
    M = fit_normal([(-L, p) for L, p, _ in sl], BASKET_K_MARGIN * math.sqrt(mt0))
    if not T or not M or T[0] <= 10:
        return None
    sdt = math.sqrt(T[1] ** 2 + M[1] ** 2) / 2
    par = {"t": "N", "T": [_r(T[0]), _r(T[1])], "M": [_r(M[0]), _r(M[1])], "l": _lim(_balanced(tl)[2], _balanced(sl)[2])}
    for key, mk, sign in (("H", "tth", 1), ("A", "tta", -1)):
        pts = [(L, p) for L, p, _ in _lines(m, mk, tag, "over")]
        fit = fit_normal(pts, sdt) if pts else None
        mu = fit[0] if fit else (T[0] + sign * M[0]) / 2
        par[key] = [_r(mu), _r(fit[1] if fit else sdt)]
    return par


def _scaled(par: dict, f_mu: float, m_mu: float):
    """Čtvrtina z poločasu/zápasu: střední hodnoty × f, sd podle sqrt (stejný poměr k výchozí jako zdroj)."""
    mt = par["T"][0] * f_mu
    kt = par["T"][1] / math.sqrt(par["T"][0])
    km = par["M"][1] / math.sqrt(par["T"][0])
    st, sm = kt * math.sqrt(mt), km * math.sqrt(mt)
    mm = m_mu
    sdt = math.sqrt(st ** 2 + sm ** 2) / 2
    return {"t": "N", "T": [_r(mt), _r(st)], "M": [_r(mm), _r(sm)], "H": [_r((mt + mm) / 2), _r(sdt)],
            "A": [_r((mt - mm) / 2), _r(sdt)], "l": par["l"]}


def basketball(m: dict) -> dict:
    out = {}
    full = _basket_part(m, "")
    h1 = _basket_part(m, "@1")
    if full:
        out[""] = full
    if h1:
        out["@1"] = h1
        # 1. a 2. čtvrtina = polovina 1. poločasu
        q = _scaled(h1, 0.5, h1["M"][0] / 2)
        out["@3"] = q
        out["@4"] = q
        if full:
            # 3. čtvrtina = polovina 2. poločasu bez prodloužení
            t2 = full["T"][0] * (1 - OT_SHARE) - h1["T"][0]
            if t2 > 0.3 * full["T"][0]:
                out["@5"] = _scaled(full, t2 / 2 / full["T"][0], (full["M"][0] - h1["M"][0]) / 2)
    return out


SPORTS = {"hokej": hockey, "fotbal": football, "basketbal": basketball}


def params(game: dict) -> dict | None:
    """game ve formátu fair.json -> {"id": matchup Pinnacle, tag: parametry} nebo None."""
    fn = SPORTS.get(game.get("s"))
    gid = _gid(game.get("m") or {})
    if not fn or not gid:
        return None
    try:
        d = fn(game["m"])
    except (ZeroDivisionError, ValueError, OverflowError, KeyError, TypeError):
        return None
    return {"id": gid, **d} if d else None
