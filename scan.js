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

  // ---- detail zápasu (všechny trhy jednoho zápasu) ----
  // eventStatId "TYP-n/k": k = 0 vč. prodloužení, 1 celý zápas (hokej: základní doba), 2 poločasy, 3 třetiny, 4 čtvrtiny, s sety
  const PER = {
    fotbal: (n, k) => (k === "1" ? 0 : k === "2" && n === 1 ? 1 : null),
    hokej: (n, k) => (k === "0" ? 0 : k === "1" ? 6 : k === "3" ? n : null),
    basketbal: (n, k) => (k === "0" ? 0 : k === "2" ? n : k === "4" ? n + 2 : null),
    tenis: (n, k) => (k === "1" ? 0 : k === "s" ? n : null),
    "šipky": (n, k) => (k === "1" ? 0 : null),
  };
  const fk = (pre, mk, per, line) => `${pre}${mk}${per ? "@" + per : ""}|${line === null || line === undefined ? "" : Number(line)}`;
  const OU = (s) => {
    const m = (s || "").trim().match(/^(Méně|Více) než ([\d.,]+)$/);
    return m ? [m[1] === "Více" ? "over" : "under", parseFloat(m[2].replace(",", "."))] : null;
  };

  function parseDetail(match, base) {
    const sport = base.sport, per = PER[sport], out = [];
    if (!per) return out;
    const tabs = match.eventTables || [];
    let H = base.home, A = base.away;
    const w = tabs.find((t) => /^WINNER_[23]W-/.test(t.eventStatId || ""));
    if (w && w.boxes && w.boxes[0] && (w.boxes[0].cells || []).length >= 2) {
      const c = w.boxes[0].cells;
      H = c[0].name; A = c[c.length - 1].name;
    }
    const side = (txt) => {
      const t = (txt || "").trim(), mh = t === H || t.startsWith(H + " "), ma = t === A || t.startsWith(A + " ");
      if (mh && ma) return H.length >= A.length ? "home" : "away";
      return mh ? "home" : ma ? "away" : null;
    };
    const tennis = sport === "tenis", fb = sport === "fotbal";
    for (const t of tabs) {
      const m = (t.eventStatId || "").match(/^([A-Za-z0-9_]+)-(\d+)\/(\w)$/);
      if (!m) continue;
      const type = m[1], n = +m[2], k = m[3], p = per(n, k);
      // tenis: handicapy a součty na Tipsportu jsou v gamech -> jen dceřiný zápas Pinnacle (g_).
      // Hlavní zápas Pinnacle má linie v setech (spread ±1.5 = aspoň jeden set), záměna dávala falešné value.
      const corner = /CORNER/.test(type), pre = corner ? ["c_"] : tennis ? ["g_"] : [""];
      for (const b of t.boxes || []) {
        for (const c of b.cells || []) {
          if (c.active === false || !(c.odd > 1)) continue;
          let r = null; // [klíče, výběr, linie]
          const nm = (c.name || "").trim();
          if (tennis && type === "TOTAL_NUMBER_OF_SETS" && k === "v") {
            const ou = OU(nm); if (ou) r = [[fk("", "total", 0, ou[1])], ou[0], ou[1]];
          } else if (tennis && type === "EXACT_RESULT" && k === "v") {
            if (nm === "2:0") r = [[fk("", "spread", 0, -1.5)], "home", -1.5];
            else if (nm === "0:2") r = [[fk("", "spread", 0, 1.5)], "away", 1.5];
          } else if (p === null) {
            continue;
          } else if (type === "WINNER_3W") {
            const dcm = nm.match(/^Neprohra (.+)$/);
            if (nm === "Nebude remíza") r = [[fk("", "dc", p)], "12", null];
            else if (dcm) { const sd = side(dcm[1]); if (sd) r = [[fk("", "dc", p)], sd === "home" ? "1x" : "x2", null]; }
            else { const sd = nm === "Remíza" ? "draw" : side(nm); if (sd) r = [[fk("", "ml3", p)], sd, null]; }
          } else if (type === "WINNER_2W") {
            if (fb) continue; // fotbal "do rozhodnutí" (pohár) nemá referenci
            const sd = side(nm); if (sd) r = [[fk("", "ml2", p)], sd, null];
          } else if (type === "DRAW_NO_BET") {
            const sd = side(nm); if (sd) r = [[fk("", "ml2", p), fk("", "dnb", p)], sd, null];
          } else if (type === "ASIAN_TOTAL" || type === "ASIAN_TOTAL_CORNER") {
            const ou = OU(nm); if (ou) r = [pre.map((x) => fk(x, "total", p, ou[1])), ou[0], ou[1]];
          } else if (type === "TOTAL_PARTICIPANT" || type === "TOTAL_CORNERS_PARTICIPANT") {
            if (tennis && k !== "1") continue; // tenis k=0 = počet vyhraných setů
            const ou = OU(nm), sd = side(b.name);
            if (ou && sd) r = [pre.map((x) => fk(x, sd === "home" ? "tth" : "tta", p, ou[1])), ou[0], ou[1]];
          } else if (/^ASIAN_(HANDICAP|HCP_CORNERS)_2W_(HOME|AWAY)$/.test(type)) {
            const hm = nm.match(/^(.+?) ([+-]?\d+(?:[.,]\d+)?)$/);
            const sd = hm && side(hm[1]);
            if (sd) {
              const L = parseFloat(hm[2].replace(",", ".")), hl = sd === "home" ? L : -L;
              r = [pre.map((x) => fk(x, "spread", p, hl)), sd, hl];
            }
          } else if (fb && p === 0) {
            if (type === "BOTH_SHOOTS_X_GOALS" && /^1 a/.test(b.name || "")) {
              const sel = { Ano: "yes", Ne: "no" }[nm]; if (sel) r = [[fk("", "btts", 0)], sel, null];
            } else if (type === "MATCH_BET_AND_TOTALS") {
              const mm = nm.match(/^(.+) a (Méně|Více) než ([\d.,]+)$/);
              if (mm) {
                const sd = mm[1] === "Remíza" ? "draw" : side(mm[1]), L = parseFloat(mm[3].replace(",", "."));
                if (sd) r = [[fk("", "mbt", 0, L)], `${sd}_${mm[2] === "Více" ? "over" : "under"}`, L];
              }
            } else if (type === "EXACT_RESULT" && /^\d+:\d+$/.test(nm)) r = [[fk("", "cs", 0)], nm, null];
            else if (type === "TOTAL_INTERVAL" && /^\d+$/.test(nm)) r = [[fk("", "tg", 0)], nm, null];
            else if (type === "Xth_GOAL" && /^1\./.test(b.name || "")) {
              const sd = nm === "Nikdo" ? "none" : side(nm); if (sd) r = [[fk("", "fg", 0)], sd, null];
            }
          }
          if (!r) continue;
          const label = `${t.name}${b.name && b.nameVisible !== false && !/^(undefined)?$/.test(b.name) ? " – " + b.name : ""}: ${nm}`;
          out.push({ ...base, market: "detail", fkeys: r[0], selection: r[1], line: r[2], odds: +c.odd, label, table: t.eventStatId,
            push: r[2] !== null && Number.isInteger(r[2]) && /total|tth|tta|spread/.test(r[0][0]) });
        }
      }
    }
    return out;
  }

  // klíč pro prohozené domácí/hosty (Tipsport má opačné pořadí než Pinnacle)
  const SWAP_SEL = { home: "away", away: "home", "1x": "x2", x2: "1x" };
  function swapKey(key, sel) {
    const m = key.match(/^(c_|g_)?([a-z0-9]+)(@\d+)?\|(.*)$/);
    if (!m) return [key, sel];
    let [, pre = "", mk, per = "", line] = m;
    if (mk === "tth") mk = "tta"; else if (mk === "tta") mk = "tth";
    if (mk === "spread" && line !== "") line = String(-Number(line));
    let s = SWAP_SEL[sel] || sel;
    if (mk === "mbt") s = sel.replace(/^(home|away)_/, (x, a) => SWAP_SEL[a] + "_");
    if (mk === "cs") s = sel.split(":").reverse().join(":");
    return [`${pre}${mk}${per}|${line}`, s];
  }

  // ---- odvozené trhy z parametrů rozdělení skóre (shodné s fair/dmath.py) ----
  // game.d = {id: zápas Pinnacle, "": celý zápas, "@6": hokej základní doba, "@1": 1. třetina/poločas, ...}
  const MAXG = 10, FACT = [1];
  for (let i = 1; i <= MAXG + 2; i++) FACT[i] = FACT[i - 1] * i;
  const pois = (k, l) => (Math.exp(-l) * l ** k) / FACT[k];
  function erf(x) { // Abramowitz–Stegun 7.1.26 (chyba < 1.5e-7)
    const s = x < 0 ? -1 : 1, t = 1 / (1 + 0.3275911 * Math.abs(x));
    const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  }
  const ncdf = (x) => 0.5 * (1 + erf(x / Math.SQRT2));
  const isInt = (x) => Math.abs(x - Math.round(x)) < 1e-9;
  function pMatrix(par) {
    if (par._mx) return par._mx;
    const n = MAXG + 1, ph = [], pa = [];
    for (let i = 0; i < n; i++) { ph.push(pois(i, par.lh)); pa.push(pois(i, par.la)); }
    const tot = ph.reduce((a, b) => a + b, 0) * pa.reduce((a, b) => a + b, 0);
    const [wh, wd, wa] = par.w;
    const mx = Array.from({ length: n + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) mx[i][j] = (ph[i] * pa[j]) / tot * (i > j ? wh : i === j ? wd : wa);
    const e = par.e || 0;
    if (e) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (Math.abs(i - j) === 1) {
      const t = mx[i][j] * e; mx[i][j] -= t;
      if (i > j) mx[i + 1][j] += t; else mx[i][j + 1] += t;
    }
    if (par.q !== null && par.q !== undefined) for (let i = 0; i < n; i++) {
      const t = mx[i][i]; mx[i][i] = 0; mx[i + 1][i] += t * par.q; mx[i][i + 1] += t * (1 - par.q);
    }
    Object.defineProperty(par, "_mx", { value: mx, enumerable: false });
    return mx;
  }
  function ouNormal(mu, sd, L) {
    let po, pu;
    if (isInt(L)) { po = 1 - ncdf((L + 0.5 - mu) / sd); pu = ncdf((L - 0.5 - mu) / sd); }
    else { po = 1 - ncdf((L - mu) / sd); pu = 1 - po; }
    const s = po + pu;
    return s > 0 ? [po / s, pu / s] : [null, null];
  }
  function dProb(par, mk, line, sel) {
    if (!par) return null;
    const L = line === null || line === undefined || line === "" ? null : Number(line);
    if (L !== null && !isInt(2 * L)) return null; // čtvrtinové linie ne
    if (par.t === "N") {
      const src = { total: "T", tth: "H", tta: "A", spread: "M" }[mk];
      if (!src || L === null || !par[src]) return null;
      const [mu, sd] = par[src];
      if (mk === "spread") { const [po, pu] = ouNormal(mu, sd, -L); return { home: po, away: pu }[sel] ?? null; }
      const [po, pu] = ouNormal(mu, sd, L);
      return { over: po, under: pu }[sel] ?? null;
    }
    if (par.t !== "P") return null;
    const mx = pMatrix(par), n = mx.length, hasQ = par.q !== null && par.q !== undefined;
    if (mk === "ml3" || mk === "ml2") {
      if ((mk === "ml3") === hasQ || L !== null) return null;
      let h = 0, d = 0, a = 0;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { if (i > j) h += mx[i][j]; else if (i === j) d += mx[i][j]; else a += mx[i][j]; }
      return (mk === "ml3" ? { home: h, draw: d, away: a } : { home: h / (h + a), away: a / (h + a) })[sel] ?? null;
    }
    if (L === null || !["total", "tth", "tta", "spread"].includes(mk)) return null;
    let up = 0, dn = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = mk === "total" ? i + j - L : mk === "tth" ? i - L : mk === "tta" ? j - L : i - j + L;
      if (x > 1e-9) up += mx[i][j]; else if (x < -1e-9) dn += mx[i][j];
    }
    const s = up + dn;
    if (s <= 0) return null;
    return (mk === "spread" ? { home: up / s, away: dn / s } : { over: up / s, under: dn / s })[sel] ?? null;
  }
  // férový kurz trhu, který Pinnacle přímo nevypisuje (jiná linie, týmové góly, třetina, čtvrtina); zdroj "D"
  function derivedEntry(game, key) {
    const d = game.d, m = key.match(/^([a-z0-9]+)(@\d+)?\|(.*)$/);
    if (!d || !m) return null;
    const [, mk, tag = "", line] = m, par = d[tag];
    if (!par) return null;
    const sels = mk === "spread" || mk === "ml2" ? ["home", "away"] : mk === "ml3" ? ["home", "draw", "away"] : ["over", "under"];
    const out = { _l: par.l ?? null, _src: "D" };
    for (const s of sels) {
      const p = dProb(par, mk, line, s);
      if (p === null || p === undefined || !(p > 0)) return null;
      out[s] = [p, `n:dp:${d.id}${tag}:${mk}:${line}:${s}`];
    }
    return out;
  }

  // záznam z férových kurzů; dvojitá šance a DNB se dopočítají z 1X2, jiné trhy z parametrů (derivedEntry)
  function entryOf(game, key) {
    if (game.m[key]) return game.m[key];
    const m = key.match(/^(dc|dnb)(@\d+)?\|$/);
    if (!m) return derivedEntry(game, key);
    const e = entryOf(game, `ml3${m[2] || ""}|`);
    if (!e || !e.home || !e.draw || !e.away) return null;
    const [h, d, a] = [e.home, e.draw, e.away];
    const out = { _l: e._l, _src: e._src };
    if (m[1] === "dc") {
      out["1x"] = [h[0] + d[0], `d:sum:${h[1]},${d[1]}`];
      out["12"] = [h[0] + a[0], `d:sum:${h[1]},${a[1]}`];
      out.x2 = [d[0] + a[0], `d:sum:${d[1]},${a[1]}`];
    } else {
      out.home = [h[0] / (h[0] + a[0]), `d:norm:${h[1]},${a[1]}`];
      out.away = [a[0] / (h[0] + a[0]), `d:norm:${a[1]},${h[1]}`];
    }
    return out;
  }

  function lookupDetail(game, o, swapped) {
    for (const k0 of o.fkeys) {
      const [key, sel] = swapped ? swapKey(k0, o.selection) : [k0, o.selection];
      const e = entryOf(game, key);
      if (e && e[sel]) return [e[sel][0], e[sel][1], e._l ?? null, e._src || "P", key];
    }
    return null;
  }

  // ---- výpočet ----
  const mkey = (market, line) => (line === null || line === undefined ? `${market}|` : `${market}|${Number(line)}`);
  const PROPS = new Set(["scorer", "player_points"]);
  const FLIP = { home: "away", away: "home" };

  function lookupMain(game, market, line, sel, swapped) {
    const s = swapped ? FLIP[sel] || sel : sel;
    const l = market === "spread" && swapped ? -line : line;
    const key = mkey(market, market === "total" || market === "spread" ? l : null);
    const e = game.m[key] || derivedEntry(game, key);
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
  function requiredEv(market, limit, cfg, src) {
    if (PROPS.has(market)) return cfg.min_ev_props;
    if (src === "M") return cfg.min_ev_model ?? cfg.min_ev_low;
    if (src === "D") return cfg.min_ev_derived ?? cfg.min_ev_model ?? cfg.min_ev_low;
    for (const tier of cfg.ev_tiers) if (limit !== null && limit !== undefined && limit >= tier.min_limit) return tier.min_ev;
    return cfg.min_ev_low;
  }

  function kelly(p, odds, cfg, frac) {
    const b = odds - 1;
    if (b <= 0) return 0;
    const f = (p * odds - 1) / b;
    if (f <= 0) return 0;
    let stake = cfg.bankroll_czk * Math.min(f * (frac ?? cfg.kelly_fraction), cfg.max_stake_pct);
    stake = Math.floor(stake / cfg.stake_rounding_czk) * cfg.stake_rounding_czk;
    return stake >= cfg.min_stake_czk ? stake : 0;
  }

  function findValue(offers, fair, cfg, now) {
    const bySport = {};
    for (const g of fair.games) (bySport[g.s] = bySport[g.s] || []).push(g);
    const cache = new Map(), kcache = new Map(), found = [], unmatched = {}, seen = new Set();
    let kambiFiltered = 0;
    for (const o of offers) {
      if (o.start_ts - now < cfg.min_minutes_to_start * 60) continue;
      if (o.market === "outright") continue; // Pinnacle závody bez přihlášení nenabízí
      if (!cache.has(o.match_id)) cache.set(o.match_id, matchEvent(o, bySport[o.sport] || [], cfg));
      const m = cache.get(o.match_id);
      if (!m) { unmatched[`${o.sport}: ${o.name} (${o.competition})`] = 1; continue; }
      let hit, pinName = `${m.ev.h} - ${m.ev.a}`, fkey;
      if (PROPS.has(o.market)) {
        hit = lookupProp(m.ev, o.market, o.player, o.line, o.selection, cfg.aliases);
        if (hit) { pinName += ` / ${hit[3]}`; hit = [hit[0], hit[1], hit[2], "P"]; }
        fkey = `${o.market}|${o.player}|${o.line}`;
      } else if (o.market === "detail") {
        hit = lookupDetail(m.ev, o, m.swapped);
        fkey = hit && hit[4];
      } else {
        hit = lookupMain(m.ev, o.market, o.line, o.selection, m.swapped);
        const [k2, s2] = m.swapped ? swapKey(mkey(o.market, o.line), o.selection) : [mkey(o.market, o.line), o.selection];
        fkey = `${k2}#${s2}`;
      }
      if (!hit) continue;
      if (o.market === "detail") fkey = `${hit[4]}#${m.swapped ? swapKey(o.fkeys[0], o.selection)[1] : o.selection}`;
      const dk = `${o.match_id}|${fkey}`;
      if (seen.has(dk)) continue; // stejný trh z výpisu i z detailu
      seen.add(dk);
      const [p, ref, limit, src] = hit;
      const isProp = PROPS.has(o.market), isModel = src === "M", isDer = src === "D";
      const maxOdds = isProp ? cfg.max_odds_props : isModel ? cfg.max_odds_model ?? cfg.max_odds : isDer ? cfg.max_odds_derived ?? cfg.max_odds : cfg.max_odds;
      const maxEv = isProp ? cfg.max_ev_props : isModel ? cfg.max_ev_model ?? cfg.max_ev : isDer ? cfg.max_ev_derived ?? cfg.max_ev : cfg.max_ev;
      const ev = p * o.odds - 1;
      const minEv = requiredEv(o.market, limit, cfg, src);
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
      const [ek, es] = String(fkey).split("#");
      const mv = es !== undefined && m.ev.m[ek] && m.ev.m[ek]._mv ? m.ev.m[ek]._mv[es] ?? null : null;
      found.push({ ...o, prob: p, fair_odds: 1 / p, ev, min_ev: minEv, pin_limit: limit, src, mv, stake: kelly(p, o.odds, cfg, isModel ? cfg.kelly_fraction_model : isDer ? cfg.kelly_fraction_derived : undefined),
        ref, pin_name: pinName, match_score: m.score });
    }
    found.sort((x, y) => y.ev - x.ev);
    // jeden tip na zápas: trhy jednoho zápasu spolu souvisí (výsledek, handicap, góly) -> jen ten nejlepší
    let tips = found;
    if (cfg.one_per_match) {
      const best = new Map();
      // vratná linie (-1, 2.0 …) vrací při přesném výsledku vklad -> skutečný zisk na sázku je menší, řadí se níž
      const rank = (t) => (t.push ? t.ev * 0.8 : t.ev);
      for (const t of [...found].sort((x, y) => rank(y) - rank(x))) {
        const b = best.get(t.match_id);
        if (!b) best.set(t.match_id, { ...t, also: [] });
        else b.also.push(`${t.label || t.market + " " + t.selection + (t.line ?? "")} @${t.odds} (+${(t.ev * 100).toFixed(1)} %)`);
      }
      tips = [...best.values()].sort((x, y) => y.ev - x.ev);
    }
    return { tips, all: found, unmatched: Object.keys(unmatched), kambiFiltered };
  }

  async function fetchTipsport(cfg) {
    const tree = await (await fetch("/rest/offer/v6/sports?fromResults=false&withLive=false&mySelectionWithLiveMatches=false")).json();
    const ids = {};
    (function walk(n) { if (n.type === "SUPERSPORT") ids[n.title] = n.id; (n.children || []).forEach(walk); })(tree.data || {});
    const offers = [], log = [], jobs = [];
    const now = Date.now();
    for (const [key, s] of Object.entries(cfg.sports)) {
      const id = ids[s.tipsport];
      if (id === undefined) { log.push(`${key}: na Tipsportu teď není`); continue; }
      for (const [market, view] of Object.entries(s.markets)) jobs.push({ key, id, market, view });
    }
    let i = 0;
    const worker = async () => {
      while (i < jobs.length) {
        const { key, id, market, view } = jobs[i++];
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
        await new Promise((res) => setTimeout(res, 200));
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, cfg.list_concurrency || 1) }, worker));
    return { offers, log };
  }

  // výběr zápasů pro detail: spárované s férovými kurzy, nejdřív ty s nejvyšším limitem Pinnacle (+ tenis zvlášť)
  function pickDetails(offers, fair, cfg, now) {
    const bySport = {}, seen = new Map();
    for (const g of fair.games) (bySport[g.s] = bySport[g.s] || []).push(g);
    for (const o of offers) {
      if (seen.has(o.match_id) || PROPS.has(o.market) || o.market === "outright" || !PER[o.sport]) continue;
      if (o.start_ts - now < cfg.min_minutes_to_start * 60 || o.start_ts - now > cfg.detail_hours_ahead * 3600) continue;
      const m = matchEvent(o, bySport[o.sport] || [], cfg);
      if (!m) { seen.set(o.match_id, null); continue; }
      const keys = Object.keys(m.ev.m || {});
      const lim = Math.max(0, ...keys.map((k) => m.ev.m[k]._l || 0));
      const base = { sport: o.sport, match_id: o.match_id, name: o.name, competition: o.competition, home: o.home, away: o.away,
        start_ts: o.start_ts, url: o.url, player: null };
      seen.set(o.match_id, { base, lim, n: keys.length });
    }
    const all = [...seen.values()].filter((x) => x && x.n > 3);
    all.sort((a, b) => b.lim - a.lim || b.n - a.n);
    // kvóta na sport, ať fotbal (nejvyšší limity) nevytlačí hokej, basket a tenis
    const quota = cfg.detail_quota || {}, used = {}, out = [];
    for (const x of all) {
      const sp = x.base.sport, q = sp === "tenis" ? cfg.detail_max_tennis : quota[sp] ?? cfg.detail_max;
      if ((used[sp] || 0) >= q) continue;
      used[sp] = (used[sp] || 0) + 1;
      out.push(x);
    }
    return out;
  }

  async function fetchDetails(targets, job, conc = 4) {
    const out = [];
    let i = 0, done = 0;
    const worker = async () => {
      while (i < targets.length) {
        const t = targets[i++];
        try {
          const r = await fetch(`/rest/offer/v3/matches/${t.base.match_id}?fromResults=false&ticketBuilderId=1`);
          if (r.ok) {
            const d = await r.json();
            if (d.match && !d.match.inLive) out.push(...parseDetail(d.match, t.base));
          }
        } catch (e) { /* jeden zápas nevadí */ }
        done++;
        if (job) job.progress = `detail ${done}/${targets.length}`;
        await new Promise((res) => setTimeout(res, 150));
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, conc) }, worker));
    return out;
  }

  async function scan(fair, cfg, job) {
    if (job) job.progress = "výpis";
    const { offers, log } = await fetchTipsport(cfg);
    const now = Date.now() / 1000;
    if (cfg.detail_max > 0 || cfg.detail_max_tennis > 0) {
      const targets = pickDetails(offers, fair, cfg, now);
      const det = await fetchDetails(targets, job, cfg.detail_concurrency);
      log.push(`detail: ${targets.length} zápasů, ${det.length} kurzů`);
      offers.push(...det);
    }
    const res = findValue(offers, fair, cfg, Date.now() / 1000);
    return { ...res, log, offers: offers.length, fair_age_min: Math.round((Date.now() / 1000 - fair.generated) / 60) };
  }

  // sken na pozadí stránky (detail trvá déle než jedno volání); stav v job.status / job.result
  function startScan(fair, cfg) {
    const job = { status: "running", progress: "start", t0: Date.now() };
    scan(fair, cfg, job).then((r) => { job.status = "done"; job.result = r; }, (e) => { job.status = "error"; job.error = String(e); });
    return job;
  }

  const DEFAULT_CFG = {
    bankroll_czk: 10000, kelly_fraction: 0.25, max_stake_pct: 0.02, min_stake_czk: 20, stake_rounding_czk: 10,
    // hranice EV: Roman chce 3 % všude (28. 11. 2026). Odstupňování podle limitu Pinnacle jde vrátit
    // např. na [{2000: 0.03}, {500: 0.05}], low 0.08, props 0.08.
    ev_tiers: [{ min_limit: 0, min_ev: 0.03 }], min_ev_low: 0.03, min_ev_props: 0.03,
    max_ev: 0.2, max_ev_props: 0.3, min_odds: 1.3, max_odds: 5, max_odds_props: 8,
    hours_ahead: 36, hours_ahead_props: 24, min_minutes_to_start: 10,
    // detail zápasů: poločasy/třetiny/čtvrtiny, góly týmů, handicapy, rohy, tenisové gamy a sety, fotbalové exotické trhy
    one_per_match: true, detail_concurrency: 5, list_concurrency: 3,
    detail_max: 60, detail_max_tennis: 25, detail_hours_ahead: 30, detail_quota: { fotbal: 30, hokej: 25, basketbal: 20, "šipky": 5 },
    // exotické trhy z modelu (btts, přesný výsledek, výsledek+góly, první gól): nejistota modelu -> vyšší práh a ⅛ Kelly
    min_ev_model: 0.05, max_ev_model: 0.3, max_odds_model: 12, kelly_fraction_model: 0.125,
    // odvozené trhy (src D): linie, týmové góly/body, třetiny a čtvrtiny dopočítané z parametrů rozdělení skóre.
    // Ověřeno proti trhům Pinnacle (listopad 2026): průměrná odchylka ~1 pb, proto práh 6 % a ⅛ Kelly.
    min_ev_derived: 0.06, max_ev_derived: 0.25, max_odds_derived: 5, kelly_fraction_derived: 0.125,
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

  return { normalize, nameSimilarity, ratio, matchEvent, parseOffers, parseDetail, swapKey, entryOf, derivedEntry, dProb, findValue, kelly, mkey, scan, startScan,
    pickDetails, requiredEv, DEFAULT_CFG };
})();

if (typeof module !== "undefined") module.exports = VB;
