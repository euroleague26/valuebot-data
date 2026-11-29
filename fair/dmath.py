"""Výpočet odvozených trhů z parametrů (sdílí build_fair, CLV ve valuebot a scan.js – musí dávat stejná čísla).

Parametry jedné části zápasu (fair.json -> game["d"][tag], tag "" = celý zápas, "@6" = hokej základní doba, "@1" ...):
  {"t": "P", "lh", "la", "w": [wh, wd, wa], "e": e, "q": q|None, "l": limit}
      Poissonova matice skóre (hokej, fotbal) kalibrovaná na 1X2; e = podíl výher o 1 gól, které
      prázdná branka změní na výhru o 2 (jen hokej); q = podíl domácích na výhrách
      v prodloužení/nájezdech (remíza v základní době se přičte jako +1 gól vítězi), None = bez prodloužení
  {"t": "N", "T": [mu, sd], "M": [mu, sd], "H": [mu, sd], "A": [mu, sd], "l": limit}
      normální rozdělení bodů (basket): T součet, M rozdíl domácí − hosté, H/A body týmů

Trhy: total|L (over/under), tth|L a tta|L (góly/body domácích/hostů), spread|L (linie domácích, home/away),
ml3 (home/draw/away, jen P bez q), ml2 (jen P s q). Celé linie: při rovnosti se vklad vrací -> podmíněno.
"""
from __future__ import annotations

import math

MAXG = 10


def pois(k: int, lam: float) -> float:
    return math.exp(-lam) * lam ** k / math.factorial(k)


def matrix(par: dict) -> list[list[float]]:
    """Matice P(i:j), velikost MAXG+2 (místo pro +1 gól z prodloužení)."""
    n = MAXG + 1
    ph = [pois(i, par["lh"]) for i in range(n)]
    pa = [pois(j, par["la"]) for j in range(n)]
    tot = sum(ph) * sum(pa)
    wh, wd, wa = par["w"]
    mx = [[0.0] * (n + 1) for _ in range(n + 1)]
    for i in range(n):
        for j in range(n):
            mx[i][j] = ph[i] * pa[j] / tot * (wh if i > j else (wd if i == j else wa))
    e = par.get("e") or 0.0
    if e:
        # prázdná branka: část výher o 1 gól skončí o 2 góly (soupeř odvolá brankáře a inkasuje)
        for i in range(n):
            for j in range(n):
                if abs(i - j) == 1:
                    t = mx[i][j] * e
                    mx[i][j] -= t
                    if i > j:
                        mx[i + 1][j] += t
                    else:
                        mx[i][j + 1] += t
    q = par.get("q")
    if q is not None:
        for i in range(n):
            t = mx[i][i]
            mx[i][i] = 0.0
            mx[i + 1][i] += t * q
            mx[i][i + 1] += t * (1 - q)
    return mx


def ncdf(x: float) -> float:
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def _is_int(x: float) -> bool:
    return abs(x - round(x)) < 1e-9


def _ou_normal(mu: float, sd: float, L: float):
    """P(nad L), P(pod L) pro celočíselnou veličinu ~ N(mu, sd), podmíněno, že nepadne přesně L."""
    if _is_int(L):
        po, pu = 1 - ncdf((L + 0.5 - mu) / sd), ncdf((L - 0.5 - mu) / sd)
    else:
        po = 1 - ncdf((L - mu) / sd)
        pu = 1 - po
    s = po + pu
    return (po / s, pu / s) if s > 0 else (None, None)


def prob(par: dict, mk: str, line, sel: str):
    """Férová pravděpodobnost výběru, nebo None (trh z parametrů nejde spočítat)."""
    if not par:
        return None
    L = None if line in (None, "") else float(line)
    if L is not None and not _is_int(2 * L):
        return None  # čtvrtinové (asijské dělené) linie ne
    if par["t"] == "N":
        src = {"total": "T", "tth": "H", "tta": "A", "spread": "M"}.get(mk)
        if not src or L is None or not par.get(src):
            return None
        mu, sd = par[src]
        if mk == "spread":
            po, pu = _ou_normal(mu, sd, -L)  # domácí pokryjí linii L, když rozdíl > −L
            return {"home": po, "away": pu}.get(sel)
        po, pu = _ou_normal(mu, sd, L)
        return {"over": po, "under": pu}.get(sel)
    if par["t"] != "P":
        return None
    mx = matrix(par)
    n = len(mx)
    cells = ((i, j, mx[i][j]) for i in range(n) for j in range(n))
    if mk in ("ml3", "ml2"):
        if (mk == "ml3") != (par.get("q") is None) or L is not None:
            return None
        h = d = a = 0.0
        for i, j, v in cells:
            if i > j:
                h += v
            elif i == j:
                d += v
            else:
                a += v
        out = {"home": h, "draw": d, "away": a} if mk == "ml3" else {"home": h / (h + a), "away": a / (h + a)}
        return out.get(sel)
    if L is None:
        return None
    up = dn = 0.0
    for i, j, v in cells:
        x = {"total": i + j - L, "tth": i - L, "tta": j - L, "spread": i - j + L}.get(mk)
        if x is None:
            return None
        if x > 1e-9:
            up += v
        elif x < -1e-9:
            dn += v
    s = up + dn
    if s <= 0:
        return None
    up, dn = up / s, dn / s
    if mk == "spread":
        return {"home": up, "away": dn}.get(sel)
    return {"over": up, "under": dn}.get(sel)


PP_K = 2.5  # body hráče: rozptyl ≈ PP_K · střední hodnota (shodné se scan.js)


def pp_mu(lp: float, p_over: float) -> float:
    """Střední hodnota bodů hráče z kurzu Pinnacle na jeho linii (normální rozdělení, sd = sqrt(PP_K·mu))."""
    from statistics import NormalDist
    z = NormalDist().inv_cdf(p_over)
    mu = lp
    for _ in range(30):
        mu = lp + math.sqrt(PP_K * max(mu, 1)) * z
    return mu


def pp_prob(lp: float, p_over: float, line: float, sel: str):
    mu = pp_mu(lp, p_over)
    po = 1 - ncdf((line - mu) / math.sqrt(PP_K * max(mu, 1)))
    return {"over": po, "under": 1 - po}.get(sel)


def prob_ref(closing: dict, ref: str):
    """CLV: ref "n:dp:<id><tag>:<trh>:<linie>:<výběr>" -> pravděpodobnost z uložených parametrů;
    "n:pp:<zápas>:<over účastník>:<linie Pinnacle>:<linie>:<výběr>" -> body hráče na jiné linii."""
    parts = ref.split(":")
    if len(parts) == 7 and parts[:2] == ["n", "pp"]:
        c = closing.get(f"p:{parts[2]}:{parts[3]}")
        if not c or isinstance(c[0], dict):
            return None
        return pp_prob(float(parts[4]), c[0], float(parts[5]), parts[6])
    if len(parts) != 6 or parts[0] != "n":
        return None
    c = closing.get(f"{parts[1]}:{parts[2]}")
    if not c or not isinstance(c[0], dict):
        return None
    return prob(c[0], parts[3], parts[4], parts[5])
