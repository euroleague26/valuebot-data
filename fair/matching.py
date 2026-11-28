"""Párování zápasů Tipsportu (česky) s událostmi Pinnacle (anglicky)."""
from __future__ import annotations

import json
import os
import re
import unicodedata
from difflib import SequenceMatcher

# České exonymy -> anglické / mezinárodní tvary (porovnává se bez diakritiky).
CZ_TO_EN = {
    # státy
    "velka britanie": "great britain", "spojene kralovstvi": "united kingdom",
    "anglie": "england", "skotsko": "scotland", "wales": "wales", "irsko": "ireland",
    "severni irsko": "northern ireland", "svycarsko": "switzerland", "rakousko": "austria",
    "nemecko": "germany", "francie": "france", "spanelsko": "spain", "italie": "italy",
    "portugalsko": "portugal", "nizozemsko": "netherlands", "belgie": "belgium",
    "lucembursko": "luxembourg", "dansko": "denmark", "svedsko": "sweden", "norsko": "norway",
    "finsko": "finland", "island": "iceland", "polsko": "poland", "cesko": "czech republic",
    "slovensko": "slovakia", "madarsko": "hungary", "slovinsko": "slovenia",
    "chorvatsko": "croatia", "srbsko": "serbia", "bosna a hercegovina": "bosnia and herzegovina",
    "cerna hora": "montenegro", "severni makedonie": "north macedonia", "albanie": "albania",
    "recko": "greece", "turecko": "turkey", "kypr": "cyprus", "malta": "malta",
    "rumunsko": "romania", "bulharsko": "bulgaria", "moldavsko": "moldova",
    "ukrajina": "ukraine", "belorusko": "belarus", "rusko": "russia", "litva": "lithuania",
    "lotyssko": "latvia", "estonsko": "estonia", "gruzie": "georgia", "armenie": "armenia",
    "azerbajdzan": "azerbaijan", "kazachstan": "kazakhstan", "izrael": "israel",
    "spojene staty": "usa", "usa": "usa", "kanada": "canada", "mexiko": "mexico",
    "brazilie": "brazil", "argentina": "argentina", "chile": "chile", "kolumbie": "colombia",
    "uruguay": "uruguay", "paraguay": "paraguay", "peru": "peru", "ekvador": "ecuador",
    "venezuela": "venezuela", "bolivie": "bolivia", "japonsko": "japan", "cina": "china",
    "jizni korea": "south korea", "severni korea": "north korea", "australie": "australia",
    "novy zeland": "new zealand", "indie": "india", "iran": "iran", "irak": "iraq",
    "saudska arabie": "saudi arabia", "katar": "qatar", "spojene arabske emiraty": "uae",
    "jordansko": "jordan", "libanon": "lebanon", "syrie": "syria", "egypt": "egypt",
    "maroko": "morocco", "alzirsko": "algeria", "tunisko": "tunisia", "nigerie": "nigeria",
    "kamerun": "cameroon", "pobrezi slonoviny": "ivory coast", "senegal": "senegal",
    "ghana": "ghana", "jihoafricka republika": "south africa", "filipiny": "philippines",
    "indonesie": "indonesia", "thajsko": "thailand", "vietnam": "vietnam",
    "novy zeland": "new zealand", "portoriko": "puerto rico", "dominikanska republika": "dominican republic",
    "kuba": "cuba", "kostarika": "costa rica", "panama": "panama", "jamajka": "jamaica",
    # města a kluby
    "mnichov": "munich", "kolin": "koln", "hamburk": "hamburg", "brémy": "bremen", "bremy": "bremen",
    "norimberk": "nurnberg", "drazdany": "dresden", "lipsko": "leipzig", "frankfurt": "frankfurt",
    "vider": "wien", "viden": "wien", "rim": "roma", "milano": "milan", "milan": "milan",
    "neapol": "napoli", "turin": "torino", "janov": "genoa", "benatky": "venezia",
    "florencie": "fiorentina", "belehrad": "belgrade", "zahreb": "zagreb", "kodan": "copenhagen",
    "lisabon": "lisbon", "moskva": "moscow", "petrohrad": "petersburg", "varsava": "warsaw",
    "krakov": "krakow", "atény": "athens", "ateny": "athens", "solun": "thessaloniki",
    "istanbul": "istanbul", "kyjev": "kyiv", "bratislava": "bratislava", "praha": "prague",
    "londyn": "london", "pariz": "paris", "marseille": "marseille", "lyon": "lyon",
    "sevilla": "sevilla", "bilbao": "bilbao", "barcelona": "barcelona", "madrid": "madrid",
    "crvena zvezda": "crvena zvezda", "bayern mnichov": "bayern munich",
    "inter milan": "inter", "ac milan": "milan", "as rim": "roma", "lazio rim": "lazio",
}

STOPWORDS = {
    "fc", "fk", "sk", "bc", "bk", "hc", "kk", "ac", "as", "sc", "cf", "cd", "ud", "afc",
    "club", "klub", "the", "de", "u", "and", "a", "basket", "basketball", "hockey",
    "calcio", "sportverein", "sv", "vfl", "vfb", "tsg", "if", "ik", "ff",
}

_aliases: dict[str, str] | None = None


def _load_aliases() -> dict[str, str]:
    """Ruční aliasy z data/aliases.json: {"tipsport jméno": "pinnacle jméno"}."""
    global _aliases
    if _aliases is None:
        path = os.path.join(os.path.dirname(__file__), "..", "data", "aliases.json")
        try:
            with open(path, encoding="utf-8") as f:
                raw = json.load(f)
            _aliases = {strip_accents(k): strip_accents(v) for k, v in raw.items()}
        except FileNotFoundError:
            _aliases = {}
    return _aliases


def strip_accents(s: str) -> str:
    s = unicodedata.normalize("NFKD", s)
    s = "".join(c for c in s if not unicodedata.combining(c))
    return s.lower().strip()


def normalize(name: str) -> str:
    s = strip_accents(name or "")
    s = re.sub(r"\(.*?\)", " ", s)          # "(1.z)", "(ž)", "(SG)"
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    aliases = _load_aliases()
    if s in aliases:
        return aliases[s]
    # nejdřív celé fráze, pak jednotlivá slova
    for cz, en in sorted(CZ_TO_EN.items(), key=lambda kv: -len(kv[0])):
        if re.search(rf"\b{re.escape(cz)}\b", s):
            s = re.sub(rf"\b{re.escape(cz)}\b", en, s)
    tokens = [t for t in s.split() if t not in STOPWORDS]
    return " ".join(tokens) if tokens else s


def name_similarity(a: str, b: str) -> float:
    na, nb = normalize(a), normalize(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    ratio = SequenceMatcher(None, na, nb).ratio()
    ta = {t for t in na.split() if len(t) >= 3}
    tb = {t for t in nb.split() if len(t) >= 3}
    tok = 0.0
    if ta and tb:
        inter = ta & tb
        if inter:
            tok = 0.5 + 0.5 * len(inter) / max(len(ta), len(tb))
        # "C.Alcaraz" vs "Carlos Alcaraz": shoda nejdelšího tokenu (příjmení)
        la, lb = max(ta, key=len), max(tb, key=len)
        if la == lb and len(la) >= 4:
            tok = max(tok, 0.85)
    return max(ratio, tok)


def pair_score(t_home: str, t_away: str, p_home: str, p_away: str) -> tuple[float, bool]:
    """Skóre shody dvojice + jestli je pořadí prohozené."""
    straight = (name_similarity(t_home, p_home) + name_similarity(t_away, p_away)) / 2
    swapped = (name_similarity(t_home, p_away) + name_similarity(t_away, p_home)) / 2
    if swapped > straight + 0.15:
        return swapped, True
    return straight, False


def match_event(tmatch: dict, candidates: list[dict], tol_min: float,
                min_score: float, min_margin: float):
    """Najde Pinnacle událost k zápasu Tipsportu. Vrací (event, swapped, score) nebo None."""
    scored = []
    for ev in candidates:
        if abs(ev["start_ts"] - tmatch["start_ts"]) > tol_min * 60:
            continue
        score, swapped = pair_score(tmatch["home"], tmatch["away"], ev["home"], ev["away"])
        scored.append((score, swapped, ev))
    if not scored:
        return None
    scored.sort(key=lambda x: -x[0])
    best = scored[0]
    if best[0] < min_score:
        return None
    if len(scored) > 1 and best[0] - scored[1][0] < min_margin:
        return None
    return best[2], best[1], best[0]
