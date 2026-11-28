// Valuebot skener – běží v prohlížeči na stránce www.tipsport.cz (stejná data, jaká načítá jejich web).
// Vstup: FAIR (férové pravděpodobnosti z fair.json), CFG (nastavení). Výstup: value tipy.
// Logika je port valuebot/matching.py, tipsport.py a main.py (testy: tests/scan.test.js).

const VB = (() => {
  const CZ_TO_EN = {
    "velka britanie": "great britain", "spojene kralovstvi": "united kingdom", "anglie": "england",
    "skotsko": "scotland", "irsko": "ireland", "severni irsko": "northern ireland", "svycarsko": "switzerland",
    "rakousko": "austria", "nemecko": "germany", "francie": "france", "spanelsko": "spain", "italie": "italy",
    "portugalsko": "portugal", "nizozemsko": "netherlands", "belgie": "belgium", "lucembursko": "luxembourg",
    "dansko": "denmark", "svedsko": "sweden", "norsko": "norway", "finsko": "finland", "island": "iceland",
    "polsko": "poland", "cesko": "czech republic", "slovensko": "slovakia", "madarsko": "hungary",
    "slovinsko": "slovenia", "chorvatsko": "croatia", "srbsko": "serbia", "bosna a hercegovina": "bosnia and herzegovina",
    "cerna hora": "montenegro", "severni makedonie": "north macedonia", "albanie": "albania", "recko": "greece",
    "turecko": "turkey", "kypr": "cyprus", "rumunsko": "romania", "bulharsko": "bulgaria", "moldavsko": "moldova",
    "ukrajina": "ukraine", "belorusko": "belarus", "rusko": "russia", "litva": "lithuania", "lotyssko": "latvia",
    "estonsko": "estonia", "gruzie": "georgia", "armenie": "armenia", "azerbajdzan": "azerbaijan",
    "kazachstan": "kazakhstan", "izrael": "israel", "spojene staty": "usa", "kanada": "canada", "mexiko": "mexico",
    "brazilie": "brazil", "kolumbie": "colombia", "ekvador": "ecuador", "bolivie": "bolivia", "japonsko": "japan",
    "cina": "china", "jizni korea": "south korea", "severni korea": "north korea", "australie": "australia",
    "novy zeland": "new zealand", "indie": "india", "saudska arabie": "saudi arabia", "katar": "qatar",
    "spojene arabske emiraty": "uae", "jordansko": "jordan", "libanon": "lebanon", "syrie": "syria",
    "maroko": "morocco", "alzirsko": "algeria", "tunisko": "tunisia", "nigerie": "nigeria", "kamerun": "cameroon",
    "pobrezi slonoviny": "ivory coast", "jihoafricka republika": "south africa", "filipiny": "philippines",
    "indonesie": "indonesia", "thajsko": "thailand", "portoriko": "puerto rico",
    "dominikanska republika": "dominican republic", "kuba": "cuba", "kostarika": "costa rica", "jamajka": "jamaica",
    "mnichov": "munich", "kolin": "koln", "hamburk": "hamburg", "bremy": "bremen", "norimberk": "nurnberg",
    "drazdany": "dresden", "lipsko": "leipzig", "viden": "wien", "rim": "roma", "milano": "milan",
    "neapol": "napoli", "turin": "torino", "janov": "genoa", "benatky": "venezia", "florencie": "fiorentina",
    "belehrad": "belgrade", "zahreb": "zagreb", "kodan": "copenhagen", "lisabon": "lisbon", "moskva": "moscow",
    "petrohrad": "petersburg", "varsava": "warsaw", "krakov": "krakow", "ateny": "athens", "solun": "thessaloniki",
    "kyjev": "kyiv", "praha": "prague", "londyn": "london", "pariz": "paris", "bayern mnichov": "bayern munich",
    "inter milan": "inter", "ac milan": "milan", "as rim": "roma", "lazio rim": "lazio",
  };
  const STOP = new Set(["fc", "fk", "sk", "bc", "bk", "hc", "kk", "ac", "as", "sc", "cf", "cd", "ud", "afc",
    "club", "klub", "the", "de", "u", "and", "a", "basket", "basketball", "hockey", "calcio", "sportverein",
    "sv", "vfl", "vfb", "tsg", "if", "ik", "ff"]);
  const CZ_SORTED = Object.entries(CZ_TO_EN).sort((x, y) => y[0].length - x[0].length)
    .map(([cz, en]) => [new RegExp(`\\b${cz.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), en]);

  const strip = (s) => (s || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();

  function normalize(name, aliases) {
    let s = strip(name).replace(/\(.*?\)/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
    if (aliases && aliases[s]) return aliases[s];
    for (const [re, en] of CZ_SORTED) { re.lastIndex = 0; if (re.test(s)) { re.lastIndex = 0; s = s.replace(re, en); } }
    const t = s.split(" ").filter((x) => x && !STOP.has(x));
    return t.length ? t.join(" ") : s;
  }

  // difflib.SequenceMatcher.ratio() bez junk heuristik (shodné s Pythonem pro krátké řetězce)
  function longest(a, b, alo, ahi, blo, bhi) {
    let bi = alo, bj = blo, bs = 0, j2len = new Map();
    for (let i = alo; i < ahi; i++) {
      const nj = new Map();
      for (let j = blo; j < bhi; j++) {
        if (a[i] === b[j]) {
          const k = (j2len.get(j - 1) || 0) + 1;
          nj.set(j, k);
          if (k > bs) { bi = i - k + 1; bj = j - k + 1; bs = k; }
        }
      }
      j2len = nj;
    }
    return [bi, bj, bs];
  }
  function ratio(a, b) {
    let m = 0;
    const q = [[0, a.length, 0, b.length]];
    while (q.length) {
      const [alo, ahi, blo, bhi] = q.pop();
      const [i, j, k] = longest(a, b, alo, ahi, blo, bhi);
      if (k) {
        m += k;
        if (alo < i && blo < j) q.push([alo, i, blo, j]);
        if (i + k < ahi && j + k < bhi) q.push([i + k, ahi, j + k, bhi]);
      }
    }
    const t = a.length + b.length;
    return t ? (2 * m) / t : 1;
  }

  function nameSimilarity(a, b, aliases) {
    const na = normalize(a, aliases), nb = normalize(b, aliases);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    const r = ratio(na, nb);
    const ta = new Set(na.split(" ").filter((t) => t.length >= 3));
    const tb = new Set(nb.split(" ").filter((t) => t.length >= 3));
    let tok = 0;
    if (ta.size && tb.size) {
      const inter = [...ta].filter((t) => tb.has(t));
      if (inter.length) tok = 0.5 + (0.5 * inter.length) / Math.max(ta.size, tb.size);
      const la = [...ta].reduce((x, y) => (y.length > x.length ? y : x));
      const lb = [...tb].reduce((x, y) => (y.length > x.length ? y : x));
      if (la === lb && la.length >= 4) tok = Math.max(tok, 0.85);
    }
    return Math.max(r, tok);
  }

  function pairScore(th, ta, ph, pa, al) {
    const straight = (nameSimilarity(th, ph, al) + nameSimilarity(ta, pa, al)) / 2;
    const swapped = (nameSimilarity(th, pa, al) + nameSimilarity(ta, ph, al)) / 2;
    return swapped > straight + 0.15 ? [swapped, true] : [straight, false];
  }

  const WOMEN_TS = /(^|\s)ž(\s|$)|\(ž\)|ženy/i, WOMEN_PIN = /\(w\)|women|female|f[ée]minin|femenin|femminil|damen|frauen|kvinn|naiset|\bw$/i;
  const isWomen = (name, re) => re.test(name || "");

  function matchEvent(t, cands, cfg) {
    const scored = [], inWindow = [];
    const tw = isWomen(t.home, WOMEN_TS) || isWomen(t.away, WOMEN_TS) || /ženy/i.test(t.competition || "");
    for (const ev of cands) {
      if (Math.abs(ev.t - t.start_ts) > cfg.match_time_tolerance_min * 60) continue;
      if (ev.lg !== undefined || ev.h) { // ženy se párují jen se ženami (Pinnacle: „Women“ v lize)
        const pw = isWomen(ev.h, WOMEN_PIN) || isWomen(ev.a, WOMEN_PIN) || WOMEN_PIN.test(ev.lg || "");
        if (pw !== tw) continue;
      }
      const [score, sw] = pairScore(t.home, t.away, ev.h, ev.a, cfg.aliases);
      scored.push([score, sw, ev]);
      inWindow.push(ev);
    }
    if (!scored.length) return null;
    scored.sort((x, y) => y[0] - x[0]);
    const best = scored[0];
    if (best[0] >= cfg.match_min_score && !(scored.length > 1 && best[0] - scored[1][0] < cfg.match_min_margin))
      return { ev: best[2], swapped: best[1], score: best[0] };
    // Záchrana: tým nemůže hrát dva zápasy najednou. Když jeden tým sedí (stejné jméno >= 0.95,
    // nebo >= 0.75 a druhý aspoň trochu >= 0.35) a takový kandidát je v časovém okně jediný, je to stejný zápas
    // (např. „Hradec Králové“ = „Mountfield HK“, „Heart of Midlothian“ = „Hearts“).
    const anchors = [];
    for (const ev of inWindow) {
      for (const sw of [false, true]) {
        const ph = sw ? ev.a : ev.h, pa = sw ? ev.h : ev.a;
        const sh = nameSimilarity(t.home, ph, cfg.aliases), sa = nameSimilarity(t.away, pa, cfg.aliases);
        const strong = Math.max(sh, sa), weak = Math.min(sh, sa);
        if (strong >= 0.95 || (strong >= 0.75 && weak >= 0.35)) anchors.push({ ev, swapped: sw, score: (sh + sa) / 2 });
      }
    }
    return anchors.length === 1 ? anchors[0] : null;
  }

  // ---- Tipsport ----
  function* iterMatches(payload, view) {
    const seen = new Set();
    function* walk(tabs) {
      for (const tab of tabs || []) {
        if (tab.matchView === view)
          for (const comp of tab.offerCompetitionAnnuals || [])
            for (const m of comp.matches || []) yield [comp, m];
        yield* walk(tab.subTabs);
      }
    }
    for (const ss of payload.offerSuperSports || [])
      for (const [comp, m] of walk(ss.tabs)) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        yield [comp, m];
      }
  }
  const valid = (o) => !!(o && o.bettingEnabled && o.odd);
  const lineOf = (label) => {
    const f = (label || "").match(/[-+]?\d+(?:[.,]\d+)?/g);
    return f ? parseFloat(f[f.length - 1].replace(",", ".")) : null;
  };

  function parseOffers(payload, market, view, sport) {
    const out = [];
    for (const [comp, m] of iterMatches(payload, view)) {
      if (m.inLive) continue;
      const home = m.participantHome, away = m.participantVisiting;
      const base = { sport, match_id: m.id, name: m.nameFull || `${home} - ${away}`, competition: comp.name || "",
        home, away, start_ts: Date.parse(m.dateClosed) / 1000, url: "https://www.tipsport.cz" + (m.url || ""), player: null };
      const opps = (m.oppRows || []).flatMap((r) => (r.oppsTab || []).filter(valid));
      if (market === "outright") {
        if (!m.race) continue;
        for (const o of opps) if (o.label) out.push({ ...base, market, line: null, selection: o.label, odds: +o.odd });
        continue;
      }
      if (!home || !away || m.race) continue;
      if (market === "ml2" || market === "ml3") {
        const by = {};
        for (const o of opps) (by[o.type] = by[o.type] || []).push(o);
        const want = market === "ml2" ? { 1: "home", 2: "away" } : { 1: "home", x: "draw", 2: "away" };
        if (Object.keys(want).some((t) => (by[t] || []).length !== 1)) continue;
        if (market === "ml2" && by.x) continue;
        for (const [t, sel] of Object.entries(want)) out.push({ ...base, market, line: null, selection: sel, odds: +by[t][0].odd });
      } else if (market === "total") {
        for (const o of opps) {
          const sel = { o: "over", u: "under" }[o.type], line = lineOf(o.label);
          if (sel && line !== null) out.push({ ...base, market, line: Math.abs(line), selection: sel, odds: +o.odd });
        }
      } else if (market === "spread") {
        for (const o of opps) {
          const sel = { 1: "home", 2: "away" }[o.type], line = lineOf(o.label);
          if (sel && line !== null) out.push({ ...base, market, line: sel === "home" ? line : -line, selection: sel, odds: +o.odd });
        }
      } else if (market === "scorer" || market === "player_points") {
        for (const row of m.oppRows || []) {
          const player = row.playerName || row.name;
          if (!player) continue;
          for (const o of row.oppsTab || []) {
            if (!valid(o)) continue;
            let sel, line = null;
            if (market === "scorer") sel = { "dá gól": "yes", "nedá gól": "no" }[(o.label || "").trim().toLowerCase()];
            else { sel = { o: "over", u: "under" }[o.type]; line = lineOf(o.label); if (line === null) continue; }
            if (sel) out.push({ ...base, market, line, selection: sel, player, odds: +o.odd });
          }
        }
      }
    }
    return out;
  }

  // ---- výpočet ----
  const mkey = (market, line) => (line === null || line === undefined ? `${market}|` : `${market}|${Number(line)}`);
  const PROPS = new Set(["scorer", "player_points"]);
  const FLIP = { home: "away", away: "home" };

  function lookupMain(game, market, line, sel, swapped) {
    const s = swapped ? FLIP[sel] || sel : sel;
    const l = market === "spread" && swapped ? -line : line;
    const e = game.m[mkey(market, market === "total" || market === "spread" ? l : null)];
    return e && e[s] ? [e[s][0], e[s][1], e._l ?? null, e._src || "P"] : null; // [p, ref, limit, zdroje]
  }

  function lookupProp(game, kind, player, line, sel, al) {
    let best = null, second = 0;
    for (const pr of game.p || []) {
      if (pr.k !== kind) continue;
      if (kind === "player_points" && (pr.l === null || line === null || Math.abs(pr.l - line) > 1e-9)) continue;
      const s = nameSimilarity(player, pr.pl, al);
      if (!best || s > best[0]) { second = best ? best[0] : second; best = [s, pr]; }
      else if (s > second) second = s;
    }
    if (!best || best[0] < 0.85 || best[0] - second < 0.05) return null;
    const o = best[1].o[sel];
    return o ? [o[0], o[1], best[1].lim ?? null, best[1].pl] : null;
  }

  // Hranice EV podle spolehlivosti férového kurzu: čím vyšší limit Pinnacle, tím přesnější kurz.
  function requiredEv(market, limit, cfg) {
    if (PROPS.has(market)) return cfg.min_ev_props;
    for (const tier of cfg.ev_tiers) if (limit !== null && limit !== undefined && limit >= tier.min_limit) return tier.min_ev;
    return cfg.min_ev_low;
  }

  function kelly(p, odds, cfg) {
    const b = odds - 1;
    if (b <= 0) return 0;
    const f = (p * odds - 1) / b;
    if (f <= 0) return 0;
    let stake = cfg.bankroll_czk * Math.min(f * cfg.kelly_fraction, cfg.max_stake_pct);
    stake = Math.floor(stake / cfg.stake_rounding_czk) * cfg.stake_rounding_czk;
    return stake >= cfg.min_stake_czk ? stake : 0;
  }

  function findValue(offers, fair, cfg, now) {
    const bySport = {};
    for (const g of fair.games) (bySport[g.s] = bySport[g.s] || []).push(g);
    const cache = new Map(), kcache = new Map(), found = [], unmatched = {};
    let kambiFiltered = 0;
    for (const o of offers) {
      if (o.start_ts - now < cfg.min_minutes_to_start * 60) continue;
      if (o.market === "outright") continue; // Pinnacle závody bez přihlášení nenabízí
      if (!cache.has(o.match_id)) cache.set(o.match_id, matchEvent(o, bySport[o.sport] || [], cfg));
      const m = cache.get(o.match_id);
      if (!m) { unmatched[`${o.sport}: ${o.name} (${o.competition})`] = 1; continue; }
      let hit, pinName = `${m.ev.h} - ${m.ev.a}`;
      if (PROPS.has(o.market)) {
        hit = lookupProp(m.ev, o.market, o.player, o.line, o.selection, cfg.aliases);
        if (hit) { pinName += ` / ${hit[3]}`; hit = [hit[0], hit[1], hit[2], "P"]; }
      } else hit = lookupMain(m.ev, o.market, o.line, o.selection, m.swapped);
      if (!hit) continue;
      const [p, ref, limit, src] = hit;
      const isProp = PROPS.has(o.market);
      const maxOdds = isProp ? cfg.max_odds_props : cfg.max_odds;
      const maxEv = isProp ? cfg.max_ev_props : cfg.max_ev;
      const ev = p * o.odds - 1;
      const minEv = requiredEv(o.market, limit, cfg);
      if (ev < minEv || ev > maxEv || o.odds < cfg.min_odds || o.odds > maxOdds) continue;
      // kontrolní filtr Kambi (jen hlavní trhy, kde ho máme)
      const kg = (fair.kambi || {})[o.sport];
      if (kg && kg.length && ["ml2", "ml3", "total"].includes(o.market)) {
        if (!kcache.has(o.match_id)) kcache.set(o.match_id, matchEvent(o, kg, cfg));
        const km = kcache.get(o.match_id);
        if (km) {
          const s = km.swapped ? FLIP[o.selection] || o.selection : o.selection;
          const e = km.ev.m[mkey(o.market, o.market === "total" ? o.line : null)];
          if (e && e[s] && o.odds < 1 / e[s]) { kambiFiltered++; continue; }
        }
      }
      found.push({ ...o, prob: p, fair_odds: 1 / p, ev, min_ev: minEv, pin_limit: limit, src, stake: kelly(p, o.odds, cfg),
        ref, pin_name: pinName, match_score: m.score });
    }
    found.sort((x, y) => y.ev - x.ev);
    return { tips: found, unmatched: Object.keys(unmatched), kambiFiltered };
  }

  async function fetchTipsport(cfg) {
    const tree = await (await fetch("/rest/offer/v6/sports?fromResults=false&withLive=false&mySelectionWithLiveMatches=false")).json();
    const ids = {};
    (function walk(n) { if (n.type === "SUPERSPORT") ids[n.title] = n.id; (n.children || []).forEach(walk); })(tree.data || {});
    const offers = [], log = [];
    const now = Date.now();
    for (const [key, s] of Object.entries(cfg.sports)) {
      const id = ids[s.tipsport];
      if (id === undefined) { log.push(`${key}: na Tipsportu teď není`); continue; }
      for (const [market, view] of Object.entries(s.markets)) {
        const hours = PROPS.has(market) ? cfg.hours_ahead_props : cfg.hours_ahead;
        const body = { results: false, highlightAnyTime: false, limit: 500, order: "DATESTART", dateFrom: now,
          dateTo: now + hours * 3600e3, type: "SUPERSPORT", id, matchViewFilters: [{ matchView: view, id: { superSportId: id } }], withLive: false };
        try {
          const r = await fetch("/rest/offer/v2/offer?limit=500", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
          if (!r.ok) { log.push(`${key}/${market}: HTTP ${r.status}`); continue; }
          const got = parseOffers(await r.json(), market, view, key);
          log.push(`${key}/${market}: ${got.length}`);
          offers.push(...got);
        } catch (e) { log.push(`${key}/${market}: chyba ${e}`); }
        await new Promise((res) => setTimeout(res, 400));
      }
    }
    return { offers, log };
  }

  async function scan(fair, cfg) {
    const { offers, log } = await fetchTipsport(cfg);
    const res = findValue(offers, fair, cfg, Date.now() / 1000);
    return { ...res, log, offers: offers.length, fair_age_min: Math.round((Date.now() / 1000 - fair.generated) / 60) };
  }

  const DEFAULT_CFG = {
    bankroll_czk: 10000, kelly_fraction: 0.25, max_stake_pct: 0.02, min_stake_czk: 20, stake_rounding_czk: 10,
    // hranice EV: Roman chce 3 % všude (28. 11. 2026). Odstupňování podle limitu Pinnacle jde vrátit
    // např. na [{2000: 0.03}, {500: 0.05}], low 0.08, props 0.08.
    ev_tiers: [{ min_limit: 0, min_ev: 0.03 }], min_ev_low: 0.03, min_ev_props: 0.03,
    max_ev: 0.2, max_ev_props: 0.3, min_odds: 1.3, max_odds: 5, max_odds_props: 8,
    hours_ahead: 36, hours_ahead_props: 24, min_minutes_to_start: 10,
    match_time_tolerance_min: 20, match_min_score: 0.62, match_min_margin: 0.08, aliases: {},
    sports: {
      basketbal: { tipsport: "Basketbal", markets: { ml2: "WINNER_FINAL_DECISION", total: "ASIAN_TOTAL_MOST_BALANCED_WHOLE_MATCH",
        spread: "ASIAN_HANDICAP_MOST_BALANCED", player_points: "TOTAL_PLAYER" } },
      hokej: { tipsport: "Lední hokej", markets: { ml2: "WINNER_FINAL_DECISION", scorer: "GOAL_SCORERS" } },
      fotbal: { tipsport: "Fotbal", markets: { ml3: "WINNER_WHOLE_MATCH", total: "ASIAN_TOTAL_25", scorer: "GOAL_SCORERS" } },
      tenis: { tipsport: "Tenis", markets: { ml2: "WINNER_WHOLE_MATCH", total: "ASIAN_TOTAL_MOST_BALANCED_WHOLE_MATCH" } },
      "šipky": { tipsport: "Šipky", markets: { ml2: "WINNER_WHOLE_MATCH" } },
    },
  };

  return { normalize, nameSimilarity, ratio, matchEvent, parseOffers, findValue, kelly, mkey, scan, requiredEv, DEFAULT_CFG };
})();

if (typeof module !== "undefined") module.exports = VB;
