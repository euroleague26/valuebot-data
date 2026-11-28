"""Odečet marže (devig), EV a velikost vkladu."""
from __future__ import annotations

import math


def devig_power(odds: list[float]) -> list[float]:
    """Férové pravděpodobnosti metodou power: najde k, aby sum((1/o)^k) == 1.

    Oproti prostému proporcionálnímu odečtu lépe zachycuje favorite-longshot bias
    (víc marže na outsiderovi). Pro 2 i 3 výsledky.
    """
    if not odds or any(o is None or o <= 1.0 for o in odds):
        raise ValueError(f"neplatné kurzy: {odds}")
    implied = [1.0 / o for o in odds]
    total = sum(implied)
    if total <= 1.0:
        # bez marže (nebo arbitráž) - jen normalizace
        return [p / total for p in implied]
    lo, hi = 1.0, 10.0
    for _ in range(100):
        k = (lo + hi) / 2
        s = sum(p ** k for p in implied)
        if s > 1.0:
            lo = k
        else:
            hi = k
    k = (lo + hi) / 2
    probs = [p ** k for p in implied]
    s = sum(probs)
    return [p / s for p in probs]


def overround(odds: list[float]) -> float:
    return sum(1.0 / o for o in odds) - 1.0


def expected_value(prob: float, odds: float) -> float:
    """EV na 1 Kč vkladu."""
    return prob * odds - 1.0


def kelly_stake(prob: float, odds: float, bankroll: float, fraction: float,
                max_pct: float, min_stake: float, rounding: float) -> float:
    """Zlomkový Kelly s limitem na sázku. Vrací 0, když nevychází kladně."""
    b = odds - 1.0
    if b <= 0:
        return 0.0
    f = (prob * odds - 1.0) / b
    if f <= 0:
        return 0.0
    stake = bankroll * min(f * fraction, max_pct)
    stake = math.floor(stake / rounding) * rounding
    return stake if stake >= min_stake else 0.0
