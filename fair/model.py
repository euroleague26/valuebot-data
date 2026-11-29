"""Exotické fotbalové trhy dopočítané z férových kurzů (Poissonův model skóre).

Vstup: férový výsledek 1X2 a počet gólů (linie x.5 nejblíž 2.5). Z nich se dopočítají očekávané
góly obou týmů; matice skóre se pak přepočítá tak, aby přesně seděla pravděpodobnost výhry/remízy/
prohry (Poisson sám remízy podhodnocuje). Výsledné trhy jsou označené "_src": "M" (model).
"""
from __future__ import annotations

import math

MAXG = 10


def _pois(k: int, lam: float) -> float:
    return math.exp(-lam) * lam ** k / math.factorial(k)


def _p_over(mu: float, line: float) -> float:
    """P(součet > linie); u celé linie podmíněno, že nepadne přesně (vratná sázka)."""
    n = int(math.floor(line))
    cdf = sum(_pois(k, mu) for k in range(n + 1))
    if abs(line - n) < 1e-9:
        eq = _pois(n, mu)
        return (1.0 - cdf) / (1.0 - eq)
    return 1.0 - cdf


def _bisect(f, lo, hi, target, it=60):
    flo = f(lo) - target
    for _ in range(it):
        mid = (lo + hi) / 2
        fm = f(mid) - target
        if (fm > 0) == (flo > 0):
            lo, flo = mid, fm
        else:
            hi = mid
    return (lo + hi) / 2


def _matrix(lh: float, la: float):
    ph = [_pois(i, lh) for i in range(MAXG + 1)]
    pa = [_pois(j, la) for j in range(MAXG + 1)]
    return [[ph[i] * pa[j] for j in range(MAXG + 1)] for i in range(MAXG + 1)]


def score_params(p_home: float, p_draw: float, p_away: float, line: float, p_over: float):
    """Parametry matice skóre kalibrované na férové 1X2 a počet gólů: (lh, la, [wh, wd, wa])."""
    mu = _bisect(lambda m: _p_over(m, line), 0.05, 12.0, p_over)
    target = p_home / (p_home + p_away)

    def ratio(d):
        lh, la = (mu + d) / 2, (mu - d) / 2
        mx = _matrix(lh, la)
        h = sum(mx[i][j] for i in range(MAXG + 1) for j in range(MAXG + 1) if i > j)
        a = sum(mx[i][j] for i in range(MAXG + 1) for j in range(MAXG + 1) if i < j)
        return h / (h + a)

    d = _bisect(ratio, -mu * 0.98, mu * 0.98, target)
    lh, la = (mu + d) / 2, (mu - d) / 2
    mx = _matrix(lh, la)
    tot = sum(map(sum, mx))
    mx = [[v / tot for v in row] for row in mx]
    h = sum(mx[i][j] for i in range(MAXG + 1) for j in range(MAXG + 1) if i > j)
    dr = sum(mx[i][i] for i in range(MAXG + 1))
    a = 1 - h - dr
    return lh, la, [p_home / h, p_draw / dr, p_away / a]


def score_matrix(p_home: float, p_draw: float, p_away: float, line: float, p_over: float):
    """Matice P(skóre i:j) kalibrovaná na férové 1X2 a počet gólů."""
    lh, la, (wh, wd, wa) = score_params(p_home, p_draw, p_away, line, p_over)
    mx = _matrix(lh, la)
    tot = sum(map(sum, mx))
    return [[v / tot * (wh if i > j else (wd if i == j else wa)) for j, v in enumerate(row)] for i, row in enumerate(mx)]


def derive(game: dict) -> dict:
    """Vrátí nové trhy pro fair.json (klíč -> {sel: [p, ref], _l, _src})."""
    m = game["m"]
    e3 = m.get("ml3|")
    if not e3:
        return {}
    ph, pd, pa = e3["home"][0], e3["draw"][0], e3["away"][0]
    base = e3["home"][1].rsplit(":", 1)[0]
    lim = e3.get("_l")
    out = {}

    def put(key, probs, src="M"):
        out[key] = {s: [round(p, 5), f"x:{base}:{key}:{s}"] for s, p in probs.items()}
        out[key]["_l"] = lim
        out[key]["_src"] = src

    # dvojitá šance: přesně z 1X2
    put("dc|", {"1x": ph + pd, "12": ph + pa, "x2": pd + pa}, src=e3.get("_src", "P"))

    tl = None
    for line in (2.5, 3.5, 1.5, 4.5):
        if f"total|{line:g}" in m:
            tl = line
            break
    if tl is None:
        return out
    p_over = m[f"total|{tl:g}"]["over"][0]
    try:
        mx = score_matrix(ph, pd, pa, tl, p_over)
    except (ZeroDivisionError, ValueError, OverflowError):
        return out
    N = range(MAXG + 1)
    p00 = mx[0][0]
    btts = sum(mx[i][j] for i in N for j in N if i > 0 and j > 0)
    put("btts|", {"yes": btts, "no": 1 - btts})
    for line in (1.5, 2.5, 3.5, 4.5):
        probs = {}
        for side, cond in (("home", lambda i, j: i > j), ("draw", lambda i, j: i == j), ("away", lambda i, j: i < j)):
            probs[f"{side}_over"] = sum(mx[i][j] for i in N for j in N if cond(i, j) and i + j > line)
            probs[f"{side}_under"] = sum(mx[i][j] for i in N for j in N if cond(i, j) and i + j < line)
        put(f"mbt|{line:g}", probs)
    put("cs|", {f"{i}:{j}": mx[i][j] for i in range(7) for j in range(7)})
    put("tg|", {str(n): sum(mx[i][n - i] for i in N if 0 <= n - i <= MAXG) for n in range(10)})
    # první gól: poměr podle očekávaných gólů (z matice)
    eh = sum(i * mx[i][j] for i in N for j in N)
    ea = sum(j * mx[i][j] for i in N for j in N)
    put("fg|", {"home": (1 - p00) * eh / (eh + ea), "none": p00, "away": (1 - p00) * ea / (eh + ea)})
    return out
