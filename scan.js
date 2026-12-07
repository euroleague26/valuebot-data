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

  // Stejné příjmení, jiné křestní jméno (Alexei vs Ilya Protas, bratři): nejde o stejného člověka.
  // Kompatibilní křestní jména = stejné první písmeno nebo podobnost >= 0.5 (Alexei/Aliaksei, Mike/Michael, Jegor/Yegor).
  function firstNameClash(a, b, aliases) {
    const ta = normalize(a, aliases).split(" ").filter((t) => t.length >= 3);
    const tb = normalize(b, aliases).split(" ").filter((t) => t.length >= 3);
    const shared = ta.filter((t) => tb.includes(t));
    if (!shared.length) return false;
    const ra = ta.filter((t) => !shared.includes(t)), rb = tb.filter((t) => !shared.includes(t));
    if (!ra.length || !rb.length) return false;
    return !ra.some((x) => rb.some((y) => x[0] === y[0] || ratio(x, y) >= 0.5));
  }

  // Obecná slova v názvech klubů: shoda jen v nich není shoda týmu ("Malvern Town - Bath City" ≠ "Bedford Town - Oxford City").
  const GENERIC = new Set(["town", "city", "united", "utd", "rovers", "athletic", "county", "wanderers", "borough", "albion", "sporting",
    "real", "club", "fc", "afc", "sc", "cf", "fk", "sk", "u17", "u18", "u19", "u20", "u21", "u23", "ii", "iii", "b", "c", "reserves", "women", "w"]);
  function coreSim(a, b, al) {
    const core = (s) => { const n = normalize(s, al), t = n.split(" ").filter((x) => !GENERIC.has(x)); return t.length ? t.join(" ") : n; };
    return nameSimilarity(core(a), core(b), al);
  }
  // aspoň jeden tým se musí shodovat i bez obecných slov
  const coreOk = (th, ta, ph, pa, sw, al) => Math.max(coreSim(th, sw ? pa : ph, al), coreSim(ta, sw ? ph : pa, al)) >= 0.6;

  function pairScore(th, ta, ph, pa, al) {
    const straight = (nameSimilarity(th, ph, al) + nameSimilarity(ta, pa, al)) / 2;
    const swapped = (nameSimilarity(th, pa, al) + nameSimilarity(ta, ph, al)) / 2;
    return swapped > straight + 0.15 ? [swapped, true] : [straight, false];
  }

  const WOMEN_TS = /(^|\s)ž(\s|$)|\(ž\)|ženy/i, WOMEN_PIN = /\(w\)|women|female|f[ée]minin|femenin|femminil|damen|frauen|kvinn|naiset|\bw$/i;
  const isWomen = (name, re) => re.test(name || "");

  function matchEvent(t, cands, cfg) {
    const scored = [], inWindow = [];
    const tw = isWomen(t.home, WOMEN_TS) || isWomen(t.away, WOMEN_TS) || /ženy|\(ž\)/i.test(t.competition || "");
    for (const ev of cands) {
      if (Math.abs(ev.t - t.start_ts) > cfg.match_time_tolerance_min * 60) continue;
      if (ev.lg !== undefined || ev.h) { // ženy se párují jen se ženami (Pinnacle: „Women“ v lize)
        const pw = isWomen(ev.h, WOMEN_PIN) || isWomen(ev.a, WOMEN_PIN) || WOMEN_PIN.test(ev.lg || "");
        if (pw !== tw) continue;
      }
      const [score, sw] = pairScore(t.home, t.away, ev.h, ev.a, cfg.aliases);
      if (!coreOk(t.home, t.away, ev.h, ev.a, sw, cfg.aliases)) continue;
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
        // tenis: shoda jen křestního jména (Michael Vrbenský vs Michael Geerts) není kotva -> jen silná shoda hráče
        if (strong >= 0.95 || (t.sport !== "tenis" && strong >= 0.75 && weak >= 0.35)) anchors.push({ ev, swapped: sw, score: (sh + sa) / 2 });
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
      // inLive neznamená "hraje se", ale "bude i v živých sázkách" (NBA, NHL, top fotbal…) – nefiltrovat.
      // Začaté zápasy vyřadí čas začátku (findValue: min_minutes_to_start, pickDetails).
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
    const ppBest = new Map(); // body hráčů: hráč|linie|výběr -> nejlepší kurz (hlavní linie i milníky)
    for (const t of tabs) {
      const m = (t.eventStatId || "").match(/^([A-Za-z0-9_]+)-(\d+)\/(\w)$/);
      if (!m) continue;
      const type = m[1], n = +m[2], k = m[3], p = per(n, k);
      // body hráče (NBA): v detailu zápasu, ne ve výpisu. TOTAL_PLAYER = box na hráče s liniemi "Méně/Více než X",
      // TOTAL_PLAYER_INTERVAL = milníky "N+" (= více než N−0.5), hráč je v názvu tabulky. k=0 = vč. prodloužení (jako Pinnacle).
      if (sport === "basketbal" && k === "0" && (type === "TOTAL_PLAYER" || type === "TOTAL_PLAYER_INTERVAL")) {
        const tm = type === "TOTAL_PLAYER_INTERVAL" ? (t.name || "").match(/^Milníky počtu bodů (.+?) včetně prodloužení$/) : null;
        if (type === "TOTAL_PLAYER_INTERVAL" && !tm) continue;
        for (const b of t.boxes || []) {
          const player = tm ? tm[1] : (b.name || "").trim();
          if (!player || /^undefined$/.test(player)) continue;
          for (const c of b.cells || []) {
            if (c.active === false || !(c.odd > 1)) continue;
            const nm = (c.name || "").trim();
            let sel, line;
            if (tm) { const mm = nm.match(/^(\d+)\+$/); if (!mm) continue; sel = "over"; line = +mm[1] - 0.5; }
            else { const ou = OU(nm); if (!ou) continue; [sel, line] = ou; }
            const key = `${player}|${line}|${sel}`;
            const prev = ppBest.get(key);
            if (prev && prev.odds >= +c.odd) continue;
            ppBest.set(key, { ...base, market: "player_points", player, line, selection: sel, odds: +c.odd,
              label: `Body hráče ${player}: ${sel === "over" ? "více" : "méně"} než ${line}`, table: t.eventStatId });
          }
        }
        continue;
      }
      // NHL: kanadské body a asistence hráče (v detailu zápasu), "Získá bod"/"Nezíská bod" = více/méně než 0.5
      if (sport === "hokej" && k === "0" && (type === "TOTAL_PLAYER_POINTS" || type === "TOTAL_ASSIST_PLAYER")) {
        const mkt = type === "TOTAL_PLAYER_POINTS" ? "player_points" : "player_assists";
        for (const b of t.boxes || []) {
          const player = (b.name || "").trim();
          if (!player || player === "undefined") continue;
          for (const c of b.cells || []) {
            if (c.active === false || !(c.odd > 1)) continue;
            const nm = (c.name || "").trim();
            let sel, line;
            if (/^Získá (bod|asistenci)$/.test(nm)) { sel = "over"; line = 0.5; }
            else if (/^Nezíská (bod|asistenci)$/.test(nm)) { sel = "under"; line = 0.5; }
            else { const ou = OU(nm); if (!ou) continue; [sel, line] = ou; }
            const key = `${mkt}|${player}|${line}|${sel}`;
            const prev = ppBest.get(key);
            if (prev && prev.odds >= +c.odd) continue;
            ppBest.set(key, { ...base, market: mkt, player, line, selection: sel, odds: +c.odd,
              label: `${mkt === "player_points" ? "Kanadské body" : "Asistence"} ${player}: ${sel === "over" ? "více" : "méně"} než ${line}`, table: t.eventStatId });
          }
        }
        continue;
      }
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
    out.push(...ppBest.values());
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

  // inverzní normální CDF (Acklamova aproximace, relativní chyba ~1e-9)
  function nppf(p) {
    const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
    const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    const pl = 0.02425;
    if (p <= 0) return -Infinity; if (p >= 1) return Infinity;
    if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p > 1 - pl) return -nppf(1 - p);
    const q = p - 0.5, r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }

  // Odvozený trh (D) zpřesněný proti liniím, které Pinnacle opravdu vypisuje:
  // 1) kotva: model se na nejbližší vypsané linii téhož trhu porovná s Pinnacle a rozdíl se odečte;
  // 2) vzdálenost: čím dál je linie od nabídky Pinnacle (v směrodatných odchylkách), tím víc se
  //    počítá s nejistotou rozptylu -> konzervativní pravděpodobnost min(Φ(z/f), Φ(z·f)), f = 1 + α·vzdálenost;
  // 3) příliš daleko (nad max_sd) nebo bez kotvy u linie daleko od středu -> trh se nebere.
  // Vrací { p, p_model, resid, dist_sd, anchor } nebo null.
  function robustDerived(game, key, sel, p, cfg) {
    const m = String(key).match(/^([a-z0-9]+)(@\d+)?\|(.*)$/);
    const d = game.d;
    if (!m || !d) return null;
    const [, mk, tag = "", lineS] = m, par = d[tag];
    if (!par) return null;
    const alpha = cfg.derived_sd_alpha ?? 0.5, maxSd = cfg.derived_max_sd ?? 1.0;
    // linie bez čísla (ml2/ml3 části zápasu): kotva neexistuje, mírné rozšíření nejistoty
    if (lineS === "" || !["total", "tth", "tta", "spread"].includes(mk)) {
      const f = 1 + alpha * (cfg.derived_unanchored_sd ?? 0.2), z = nppf(p);
      return { p: Math.min(ncdf(z / f), ncdf(z * f)), p_model: p, resid: 0, dist_sd: null, anchor: null };
    }
    const L = Number(lineS);
    // směrodatná odchylka veličiny, na kterou se sází
    let sd;
    if (par.t === "N") { const src = { total: "T", tth: "H", tta: "A", spread: "M" }[mk]; sd = par[src] && par[src][1]; }
    else if (par.t === "P") sd = Math.sqrt(mk === "tth" ? par.lh : mk === "tta" ? par.la : par.lh + par.la);
    if (!(sd > 0)) return null;
    // vypsané linie Pinnacle téhož trhu: stejná část zápasu, u hokeje "vč. prodloužení" i základní doba (@6),
    // ze které se celý zápas odvozuje
    const refTags = [tag];
    if (tag === "" && par.t === "P" && par.q !== null && par.q !== undefined && d["@6"]) refTags.push("@6");
    let best = null;
    for (const rt of refTags) {
      const rpar = d[rt];
      for (const [k, e] of Object.entries(game.m)) {
        const km = k.match(/^([a-z0-9]+)(@\d+)?\|(-?[\d.]+)$/);
        if (!km || km[1] !== mk || (km[2] || "") !== rt || !e[sel] || e._src === "D") continue;
        const Lp = Number(km[3]), pm = dProb(rpar, mk, Lp, sel);
        if (pm === null || pm === undefined) continue;
        const dist = Math.abs(L - Lp) + (rt === tag ? 0 : 0.25); // jiná část zápasu = o kousek horší kotva
        if (!best || dist < best.dist) best = { dist, Lp, rt, resid: pm - e[sel][0] };
      }
    }
    let pa = p, distSd;
    if (best) { pa = p - best.resid; distSd = Math.abs(L - best.Lp) / sd; }
    else {
      // Pinnacle tenhle trh vůbec nevypisuje (např. čtvrtiny, týmové body): vzdálenost od středu rozdělení
      const mu = par.t === "N" ? par[{ total: "T", tth: "H", tta: "A", spread: "M" }[mk]][0]
        : mk === "tth" ? par.lh : mk === "tta" ? par.la : mk === "total" ? par.lh + par.la : par.lh - par.la;
      const center = mk === "spread" ? -mu : mu; // linie spreadu domácích je záporná u favorita domácích
      distSd = Math.max(cfg.derived_unanchored_sd ?? 0.2, Math.abs(L - center) / sd);
    }
    if (distSd > maxSd) return null;
    pa = Math.min(0.99, Math.max(0.01, pa));
    const f = 1 + alpha * distSd, z = nppf(pa);
    return { p: Math.min(ncdf(z / f), ncdf(z * f)), p_model: p, resid: best ? best.resid : 0, dist_sd: distSd, anchor: best ? `${mk}${best.rt}|${best.Lp}` : null };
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
  const PROPS = new Set(["scorer", "player_points", "player_assists", "player_rebounds"]);
  const LINE_PROPS = new Set(["player_points", "player_assists", "player_rebounds"]); // props s linií (over/under)
  const FLIP = { home: "away", away: "home" };

  function lookupMain(game, market, line, sel, swapped) {
    const s = swapped ? FLIP[sel] || sel : sel;
    const l = market === "spread" && swapped ? -line : line;
    const key = mkey(market, market === "total" || market === "spread" ? l : null);
    const e = game.m[key] || derivedEntry(game, key);
    return e && e[s] ? [e[s][0], e[s][1], e._l ?? null, e._src || "P"] : null; // [p, ref, limit, zdroje]
  }

  // Body hráče (NBA): rozdělení ~ normální, rozptyl ≈ k·střední hodnota (k = 2.5; 25 bodů -> sd 7.9, 12 bodů -> sd 5.5).
  // Ze kurzu Pinnacle na jeho linii se dopočítá střední hodnota, z ní pravděpodobnost na jiné linii Tipsportu.
  // Shodné s fair/dmath.py (pp_mu, pp_prob) – CLV ref "n:pp:<zápas>:<over účastník>:<linie Pinnacle>:<linie>:<výběr>".
  const PP_K = 2.5;
  function ppMu(Lp, pOver) {
    let mu = Lp;
    for (let it = 0; it < 30; it++) mu = Lp + Math.sqrt(PP_K * Math.max(mu, 1)) * nppf(pOver);
    return mu;
  }
  function ppProb(Lp, pOver, L, sel) {
    const mu = ppMu(Lp, pOver), sd = Math.sqrt(PP_K * Math.max(mu, 1)), po = 1 - ncdf((L - mu) / sd);
    return sel === "over" ? po : sel === "under" ? 1 - po : null;
  }

  // [p, ref, limit, hráč Pinnacle, zdroj]; u bodů hráče i jiná linie než Pinnacle (zdroj D, viz ppProb)
  function lookupProp(game, kind, player, line, sel, al, cfg) {
    let best = null, second = 0;
    const byName = new Map();
    for (const pr of game.p || []) {
      if (pr.k !== kind) continue;
      if (LINE_PROPS.has(kind) && (pr.l === null || line === null)) continue;
      const nk = normalize(pr.pl); // Pinnacle i Kalshi pro stejného hráče = jedna skupina
      if (byName.has(nk)) { byName.get(nk).push(pr); continue; }
      byName.set(nk, [pr]);
      const s = firstNameClash(player, pr.pl, al) ? Math.min(0.6, nameSimilarity(player, pr.pl, al)) : nameSimilarity(player, pr.pl, al);
      if (!best || s > best[0]) { second = best ? best[0] : second; best = [s, nk, pr.pl]; }
      else if (s > second) second = s;
    }
    if (!best || best[0] < 0.85 || best[0] - second < 0.05) return null;
    const props = byName.get(best[1]);
    best[1] = best[2]; // dál se používá jméno hráče
    if (!LINE_PROPS.has(kind)) { // střelci: přednost Pinnacle před Kalshi (zdroj "K" = vyšší práh, menší vklad)
      const pr = [...props].sort((a, b) => (a.src === "K") - (b.src === "K"))[0], o = pr.o[sel];
      return o ? [o[0], o[1], pr.lim ?? null, best[1] + (pr.src === "K" ? " (Kalshi)" : ""), pr.src || "P"] : null;
    }
    // přesná linie: přednost Pinnacle před Kalshi (src "K")
    const exact = props.filter((pr) => Math.abs(pr.l - line) < 1e-9).sort((a, b) => (a.src === "K") - (b.src === "K"))[0];
    if (exact) { const o = exact.o[sel]; return o ? [o[0], o[1], exact.lim ?? null, best[1] + (exact.src === "K" ? " (Kalshi)" : ""), exact.src || "P"] : null; }
    // jiná linie: jen body hráčů v basketu (normální rozdělení), poloviční linie, nejvýš pp_alt_max_sd od linie Pinnacle.
    // Hokej (0.5/1.5 bodu) má malé počty, normální přiblížení neplatí -> jen přesná linie.
    if (kind !== "player_points" || game.s !== "basketbal" || !cfg || !(cfg.pp_alt_max_sd > 0) || Math.abs(2 * line - Math.round(2 * line)) > 1e-9 || Number.isInteger(line)) return null;
    const near = props.filter((pr) => pr.src !== "K" && pr.o.over && pr.o.under && !Number.isInteger(pr.l)).sort((a, b) => Math.abs(a.l - line) - Math.abs(b.l - line))[0];
    if (!near) return null;
    const pOver = near.o.over[0], mu = ppMu(near.l, pOver), sd = Math.sqrt(PP_K * Math.max(mu, 1));
    const distSd = Math.abs(line - near.l) / sd;
    if (distSd > cfg.pp_alt_max_sd) return null;
    const p0 = ppProb(near.l, pOver, line, sel);
    if (!(p0 > 0 && p0 < 1)) return null;
    // stejná pojistka jako u ostatních odvozených trhů: nejistota roste se vzdáleností od linie Pinnacle
    const f = 1 + (cfg.derived_sd_alpha ?? 0.5) * distSd, z = nppf(p0);
    const p = Math.min(ncdf(z / f), ncdf(z * f));
    const ref = `n:pp:${near.o.over[1].replace(/^p:/, "")}:${near.l}:${line}:${sel}`;
    return [p, ref, near.lim ?? null, `${best[1]} (linie ${near.l})`, "D"];
  }

  // Hranice EV podle spolehlivosti férového kurzu: čím vyšší limit Pinnacle, tím přesnější kurz.
  function requiredEv(market, limit, cfg, src) {
    // střelci s nízkým limitem Pinnacle (fotbal běžně 100 $): férový kurz je nepřesný a Tipsport má na střelce velkou marži
    if (market === "scorer" && src !== "K" && !(limit >= (cfg.scorer_low_limit ?? 0))) return Math.max(cfg.min_ev_props, cfg.min_ev_scorer_low ?? 0);
    if (PROPS.has(market)) return src === "D" ? cfg.min_ev_props_derived ?? cfg.min_ev_derived : src === "K" ? cfg.min_ev_props_kalshi ?? 0.06 : cfg.min_ev_props;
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

  // Výběr trhů (cfg.focus): {sport: [regex klíče trhu]}. Klíč = props "scorer"/"player_points",
  // jinak klíč férových kurzů ("ml3|", "ml2@1|", "total|2.5", "g_total|22.5" …). Sport mimo focus se nebere.
  // Bez cfg.focus se berou všechny trhy. Položka může být i {re, min_limit, direct}: trh jen při limitu Pinnacle
  // aspoň min_limit, a s direct jen přímo vypsaná linie (zdroj P, případně P+S+K), ne odvozená (D) ani model (M).
  function inFocus(o, hit, cfg) {
    if (!cfg.focus) return true;
    const pats = cfg.focus[o.sport];
    if (!pats) return false;
    const key = PROPS.has(o.market) ? o.market : o.market === "detail" ? hit[4] : mkey(o.market, o.line);
    const limit = hit[2], src = String(hit[3] || "P");
    return pats.some((p) => {
      if (typeof p === "string") return new RegExp(p).test(key);
      if (!new RegExp(p.re).test(key)) return false;
      if (p.min_limit && !(limit >= p.min_limit)) return false;
      return !(p.direct && !src.startsWith("P"));
    });
  }

  function findValue(offers, fair, cfg, now) {
    const bySport = {};
    for (const g of fair.games) (bySport[g.s] = bySport[g.s] || []).push(g);
    const cache = new Map(), kcache = new Map(), found = [], unmatched = {}, seen = new Set();
    let kambiFiltered = 0;
    const ppStat = { exact: 0, alt: 0, kalshi: 0, none: 0 }; // body hráčů: shoda linie / jiná linie / hráč nebo zápas bez Pinnacle
    for (const o of offers) {
      if (o.start_ts - now < cfg.min_minutes_to_start * 60) continue;
      if (o.market === "outright") continue; // Pinnacle závody bez přihlášení nenabízí
      if (!cache.has(o.match_id)) cache.set(o.match_id, matchEvent(o, bySport[o.sport] || [], cfg));
      const m = cache.get(o.match_id);
      if (!m) { unmatched[`${o.sport}: ${o.name} (${o.competition})`] = 1; continue; }
      let hit, pinName = `${m.ev.h} - ${m.ev.a}`, fkey;
      if (PROPS.has(o.market)) {
        hit = lookupProp(m.ev, o.market, o.player, o.line, o.selection, cfg.aliases, cfg);
        if (o.market === "player_points") ppStat[hit ? (hit[4] === "D" ? "alt" : hit[4] === "K" ? "kalshi" : "exact") : "none"]++;
        if (hit) { pinName += ` / ${hit[3]}`; hit = [hit[0], hit[1], hit[2], hit[4]]; }
        fkey = `${o.market}|${o.player}|${o.line}|${o.selection}`; // i výběr: jinak by "méně" za "více" vypadlo jako duplicita
      } else if (o.market === "detail") {
        hit = lookupDetail(m.ev, o, m.swapped);
        fkey = hit && hit[4];
      } else {
        hit = lookupMain(m.ev, o.market, o.line, o.selection, m.swapped);
        const [k2, s2] = m.swapped ? swapKey(mkey(o.market, o.line), o.selection) : [mkey(o.market, o.line), o.selection];
        fkey = `${k2}#${s2}`;
      }
      if (!hit) continue;
      if (!inFocus(o, hit, cfg)) continue;
      if (o.market === "detail") fkey = `${hit[4]}#${m.swapped ? swapKey(o.fkeys[0], o.selection)[1] : o.selection}`;
      const dk = `${o.match_id}|${fkey}`;
      if (seen.has(dk)) continue; // stejný trh z výpisu i z detailu
      seen.add(dk);
      let [p, ref, limit, src] = hit, dinfo = null;
      if (src === "D" && !PROPS.has(o.market)) { // body hráčů mají pojistku už v lookupProp
        const [dk0, ds0] = String(fkey).split("#");
        dinfo = robustDerived(m.ev, dk0, ds0, p, cfg);
        if (!dinfo) continue;
        p = dinfo.p;
      }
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
      found.push({ ...o, prob: p, fair_odds: 1 / p, ev, min_ev: minEv, pin_limit: limit, src, mv, stake: kelly(p, o.odds, cfg, isModel ? cfg.kelly_fraction_model : isDer ? cfg.kelly_fraction_derived : src === "K" ? cfg.kelly_fraction_kalshi ?? 0.125 : undefined),
        ref, pin_name: pinName, match_score: m.score, d: dinfo && { p_model: +dinfo.p_model.toFixed(4), resid: +dinfo.resid.toFixed(4), dist_sd: dinfo.dist_sd === null ? null : +dinfo.dist_sd.toFixed(2), anchor: dinfo.anchor } });
    }
    found.sort((x, y) => y.ev - x.ev);
    // jeden tip na zápas: trhy jednoho zápasu spolu souvisí (výsledek, handicap, góly) -> jen ten nejlepší
    let tips = found;
    if (cfg.one_per_match) {
      const best = new Map();
      // vratná linie (-1, 2.0 …) vrací při přesném výsledku vklad -> skutečný zisk na sázku je menší, řadí se níž
      const rank = (t) => (t.push ? t.ev * 0.8 : t.ev);
      // body hráčů: zvlášť za každého hráče (nejvýš props_per_match hráčů na zápas), ne v soutěži s trhy zápasu
      const propCount = new Map();
      for (const t of [...found].sort((x, y) => rank(y) - rank(x))) {
        const isP = PROPS.has(t.market), gk = isP ? `${t.match_id}|p|${t.player}` : t.match_id;
        if (isP && !best.has(gk)) {
          const n = propCount.get(t.match_id) || 0;
          if (n >= (cfg.props_per_match ?? 3)) continue;
          propCount.set(t.match_id, n + 1);
        }
        const b = best.get(gk);
        if (!b) best.set(gk, { ...t, also: [] });
        else b.also.push(`${t.label || t.market + " " + t.selection + (t.line ?? "")} @${t.odds} (+${(t.ev * 100).toFixed(1)} %)`);
      }
      tips = [...best.values()].sort((x, y) => y.ev - x.ev);
    }
    return { tips, all: found, unmatched: Object.keys(unmatched), kambiFiltered, pp: ppStat };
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
        start_ts: o.start_ts, url: o.url, player: null, book: o.book || "Tipsport" };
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
            // inLive = zápas bude mít živé sázky, ne že se hraje (běžící zápas vrací prázdný detail) -> nefiltrovat
            if (d.match && d.match.eventTables) out.push(...parseDetail(d.match, t.base));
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
    // staré férové kurzy = falešné value (Tipsport už se posunul, Pinnacle v datech ještě ne) -> tipy nevydávat
    const age = Math.round((Date.now() / 1000 - fair.generated) / 60);
    if (cfg.max_fair_age_min && age > cfg.max_fair_age_min) {
      return { tips: [], all: [], unmatched: [], kambiFiltered: 0, pp: { exact: 0, alt: 0, kalshi: 0, none: 0 }, offers: 0, fair_age_min: age,
        log: [`STARÉ DATA: férové kurzy jsou ${age} min staré (limit ${cfg.max_fair_age_min}) – tipy nevydávám, počkej na další běh fair-odds`] };
    }
    // Tipsport jde dočasně vypnout (cfg.books.tipsport = false, 7. 12. 2026: Roman sází na Betanu)
    if (cfg.books && cfg.books.tipsport === false) {
      return { tips: [], all: [], unmatched: [], kambiFiltered: 0, pp: { exact: 0, alt: 0, kalshi: 0, none: 0 }, offers: 0, fair_age_min: age,
        log: ["Tipsport je pozastavený (cfg.books.tipsport = false) – skenuj Betano (VB.betano…)"] };
    }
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
    const pp = res.pp;
    // do posledního řádku logu (skill zobrazuje jen ten)
    const ppTxt = `body hráčů ${pp.exact} přesně / ${pp.alt} jiná linie / ${pp.kalshi} Kalshi / ${pp.none} bez zdroje`;
    if (log.length && /^detail:/.test(log[log.length - 1])) log[log.length - 1] += ` | ${ppTxt}`; else log.push(ppTxt);
    return { ...res, log, offers: offers.length, fair_age_min: Math.round((Date.now() / 1000 - fair.generated) / 60) };
  }

  // sken na pozadí stránky (detail trvá déle než jedno volání); stav v job.status / job.result
  function startScan(fair, cfg) {
    const job = { status: "running", progress: "start", t0: Date.now() };
    scan(fair, cfg, job).then((r) => { job.status = "done"; job.result = r; }, (e) => { job.status = "error"; job.error = String(e); });
    return job;
  }

  // ---- Betano (www.betano.cz) ----
  // Betano se nečte jeho API: skener jen přečte data, která už má otevřená stránka v prohlížeči –
  // výpis „Nadcházející“ (stav aplikace: upcoming.blocks) a detail zápasu (window.initial_state, záložka Populární).
  // Mezi stránkami přechází browser_repl (skill najdi-value), výpočet běží v druhém tabu (betanoTargets, betanoScan).

  // Běží na stránce betano.cz; předává se jako text (String(VB.betanoExtract)), proto nesmí nic brát zvenku.
  function betanoExtract() {
    const sel = (s) => [s.name || "", +s.price, s.handicap ?? 0, s.fullName || null, s.columnIndex ?? 0];
    const mk = (m) => {
      const o = { t: String(m.type), n: m.name || "", s: (m.selections || []).map(sel) };
      const tl = m.tableLayout;
      if (tl && tl.rows) o.tl = { title: tl.title || "", cols: (tl.columnTitles || []).map((c) => c.title || ""),
        rows: tl.rows.map((r) => ({ title: r.title || "", s: (r.groupSelections || []).flatMap((g) => g.selections || []).map(sel) })) };
      return o;
    };
    const ev = (e) => ({ id: String(e.id), name: e.name || "", url: e.url || "", start: e.startTime,
      lg: [e.regionName, e.leagueName].filter(Boolean).join(" - "), parts: (e.participants || []).map((p) => p.name),
      mk: [...(e.markets || []), ...(e.sixPackBlocks || []).flatMap((b) => b.columns || [])].map(mk) });
    const d = window.initial_state && window.initial_state.data;
    if (d && d.event && d.event.markets) return { kind: "event", events: [ev(d.event)] };
    const root = document.querySelector("#app");
    const store = root && root.__vue_app__ && root.__vue_app__.config.globalProperties.$store;
    const u = store && store.state.upcoming;
    if (!u) return { kind: "none", events: [] };
    return { kind: "list", loading: !!u.isContentLoading, content: u.contentUrl || "",
      days: ((u.calendar && u.calendar.dates) || []).filter((x) => !x.hours).map((x) => x.date),
      events: (u.blocks || []).flatMap((b) => (b.events || []).map(ev)) };
  }

  // typ trhu Betana -> [trh, část, druh výběru]. Část: 0 celý zápas (basket a tenis vč. prodloužení), 6 hokej základní doba,
  // 1 = 1. poločas / třetina, basket čtvrtiny n+2 (shodně s PER u Tipsportu); "per" = číslo části z názvu trhu, "row" = z řádku tabulky.
  // Hokejový handicap AHOT vynechán: Betano neuvádí, jestli je vč. prodloužení.
  const BT_MAP = {
    basketbal: { H2HT: ["ml2", 0, "side"], FHOT: ["spread", 0, "hcp"], FTPO: ["total", 0, "ou"], OUHO: ["tth", 0, "ou"], OUAO: ["tta", 0, "ou"],
      "1DNB": ["ml2", 1, "side"], FAHT: ["spread", 1, "hcp"], OUH1: ["total", 1, "ou"], FH1H: ["tth", 1, "ou"], FH1A: ["tta", 1, "ou"],
      T1DN: ["ml2", 3, "side"], FT1H: ["spread", 3, "hcp"], FP1O: ["total", 3, "ou"] },
    hokej: { H2HT: ["ml2", 0, "side"], MRES: ["ml3", 6, "res"], DBLC: ["dc", 6, "dc"], HCTG: ["total", 6, "ou"],
      HGTO: ["tth", 6, "ou"], AGTO: ["tta", 6, "ou"], A3088: ["ml3", "per", "res"], TGPR: ["total", "per", "ou"] },
    fotbal: { MRES: ["ml3", 0, "res"], DBLC: ["dc", 0, "dc"], DNOB: ["dnb", 0, "side"], HCTG: ["total", 0, "ou"],
      OUHG: ["tth", 0, "ou"], OUAG: ["tta", 0, "ou"], H1RS: ["ml3", 1, "res"], OUH1: ["total", 1, "ou"], BTSC: ["btts", 0, "yn"],
      CSFT: ["cs", 0, "cs"], CNOU: ["c_total", 0, "ou"], XOF2: ["c_tth", 0, "ou"], YOF2: ["c_tta", 0, "ou"], COU1: ["c_total", 1, "ou"] },
    // tenis: gamy (g_) se párují jen s gamy Pinnacle; sety: 2-0 / 0-2, „vyhraje set“ = ±1.5 setu, „oba vyhrají set“ = víc než 2.5 setu
    tenis: { HTOH: ["ml2", 0, "side"], HTHP: ["ml2", 0, "side"], STWN: ["ml2", "row", "side"], TGHC: ["g_spread", 0, "hcp"],
      FTGO: ["g_total", 0, "ou"], TGOU: ["g_total", 0, "ou"], BTOF: ["spread", 0, "sets"], BPWS: ["total", 0, "both"],
      P1WS: ["spread", 0, "p1"], P2WS: ["spread", 0, "p2"] },
  };
  const BT_SLUG = { fotbal: "fotbal", hokej: "ledni-hokej", basketbal: "basketbal", tenis: "tenis" };
  const bkey = (mk, per, line) => `${mk}${per ? "@" + per : ""}|${line === null || line === undefined ? "" : Number(line)}`;

  // syrová událost z betanoExtract -> nabídky ve stejném tvaru jako detail Tipsportu (market "detail" + fkeys) a props
  function parseBetano(e, sport) {
    const map = BT_MAP[sport];
    if (!map) return [];
    let [H, A] = e.parts && e.parts.length === 2 ? e.parts : (e.name || "").split(" - ");
    if (!H || !A) return [];
    H = H.trim(); A = A.trim();
    const base = { sport, match_id: `betano:${e.id}`, name: e.name || `${H} - ${A}`, competition: e.lg || "", home: H, away: A,
      start_ts: e.start / 1000, url: "https://www.betano.cz" + (e.url || ""), player: null, book: "Betano" };
    const side = (txt) => {
      const t = (txt || "").trim(), mh = t === H || t.startsWith(H + " "), ma = t === A || t.startsWith(A + " ");
      if (mh && ma) return H.length >= A.length ? "home" : "away";
      return mh ? "home" : ma ? "away" : null;
    };
    const num = (s) => { const f = String(s || "").match(/[-+]?\d+(?:[.,]\d+)?/g); return f ? parseFloat(f[f.length - 1].replace(",", ".")) : null; };
    const out = [], best = new Map();
    const bo5 = e.mk.some((m) => m.t === "BTOF" && m.s.some((s) => /^3\s*-/.test(s[0])));
    for (const m of e.mk) {
      // props: body hráčů (basket, milníky „N+“ nebo méně/více) a střelci (fotbal, hokej; sloupec „Ano“)
      const BT_PROP = { PLNP: "player_points", PALA: "player_assists", PLTR: "player_rebounds" };
      if (m.tl && ((sport === "basketbal" && BT_PROP[m.t]) || ((sport === "fotbal" || sport === "hokej") && m.t === "PSCR"))) {
        const market = sport === "basketbal" ? BT_PROP[m.t] : "scorer";
        for (const r of m.tl.rows) {
          const player = (r.title || "").trim();
          if (!player) continue;
          for (const [nm, odd, , , col] of r.s) {
            if (!(odd > 1)) continue;
            let sel, line = null;
            if (market === "scorer") { if (col !== 0) continue; sel = "yes"; }
            else {
              const mm = nm.match(/^(\d+)\+$/), ou = nm.match(/^(Více|Méně) než ([\d.,]+)$/);
              if (mm) { sel = "over"; line = +mm[1] - 0.5; }
              else if (ou) { sel = ou[1] === "Více" ? "over" : "under"; line = parseFloat(ou[2].replace(",", ".")); }
              else continue;
            }
            const key = `${market}|${player}|${line}|${sel}`, prev = best.get(key);
            if (prev && prev.odds >= odd) continue;
            best.set(key, { ...base, market, player, line, selection: sel, odds: odd,
              label: market === "scorer" ? `Střelec gólu ${player}: dá gól`
                : `${{ player_points: "Body", player_assists: "Asistence", player_rebounds: "Doskoky" }[market]} hráče ${player}: ${sel === "over" ? "více" : "méně"} než ${line}` });
          }
        }
        continue;
      }
      const spec = map[m.t];
      if (!spec) continue;
      const [mk, per0, kind] = spec;
      if (bo5 && ["sets", "both", "p1", "p2"].includes(kind)) continue;
      const rows = m.tl ? m.tl.rows.map((r) => [r.title, r.s]) : [];
      if (m.s.length) rows.unshift([null, m.s]);
      for (const [rt, sels] of rows) {
        let per = per0;
        if (per0 === "per") { const pm = (m.n || "").match(/(?:Třetina|Čtvrtina|Poločas|Set)\s*(\d+)/i); per = pm ? +pm[1] : null; }
        if (per0 === "row") per = /^\d+$/.test(String(rt || "").trim()) ? +rt : null;
        if (per === null) continue;
        for (const [nm0, odd, hc, full] of sels) {
          if (!(odd > 1)) continue;
          const nm = nm0.trim();
          let r = null; // [klíče, výběr, linie]
          if (kind === "side") {
            const sd = side(nm) || side(full);
            if (sd) r = [mk === "dnb" ? [bkey("ml2", per), bkey("dnb", per)] : [bkey(mk, per)], sd, null];
          } else if (kind === "res") {
            const sd = { 1: "home", 0: "draw", 2: "away", "Remíza": "draw" }[nm] || side(nm);
            if (sd) r = [[bkey(mk, per)], sd, null];
          } else if (kind === "dc") {
            let sd = { 10: "1x", "1X": "1x", "02": "x2", X2: "x2", 12: "12" }[nm];
            if (!sd) {
              const parts = nm.split(/\s*\/\s*|\s+nebo\s+/);
              if (parts.length === 2) {
                const dr = parts.findIndex((p) => /^remíza$/i.test(p));
                if (dr < 0) sd = side(parts[0]) && side(parts[1]) ? "12" : null;
                else { const o = side(parts[1 - dr]); sd = o === "home" ? "1x" : o === "away" ? "x2" : null; }
              }
            }
            if (sd) r = [[bkey(mk, per)], sd, null];
          } else if (kind === "hcp") {
            const sd = side(nm) || side(full), L = hc || num(nm);
            if (sd && L !== null) { const hl = sd === "home" ? L : -L; r = [[bkey(mk, per, hl)], sd, hl]; }
          } else if (kind === "ou") {
            const ou = nm.match(/^(Více|Méně) než/), L = hc || num(nm);
            if (ou && L !== null) r = [[bkey(mk, per, L)], ou[1] === "Více" ? "over" : "under", L];
          } else if (kind === "yn") {
            const sd = { Ano: "yes", Ne: "no" }[nm]; if (sd) r = [[bkey(mk, per)], sd, null];
          } else if (kind === "cs") {
            const cm = nm.match(/^(\d+)\s*-\s*(\d+)$/); if (cm) r = [[bkey(mk, per)], `${cm[1]}:${cm[2]}`, null];
          } else if (kind === "sets") {
            if (/^2\s*-\s*0$/.test(nm)) r = [[bkey("spread", 0, -1.5)], "home", -1.5];
            else if (/^0\s*-\s*2$/.test(nm)) r = [[bkey("spread", 0, 1.5)], "away", 1.5];
          } else if (kind === "both") {
            const sd = { Ano: "over", Ne: "under" }[nm]; if (sd) r = [[bkey("total", 0, 2.5)], sd, 2.5];
          } else if (kind === "p1" || kind === "p2") {
            const yes = { Ano: true, Ne: false }[nm];
            if (yes !== undefined) {
              const hl = kind === "p1" ? 1.5 : -1.5; // domácí +1.5 = domácí vyhraje set; hosté +1.5 = linie domácích -1.5
              r = [[bkey("spread", 0, hl)], (kind === "p1") === yes ? "home" : "away", hl];
            }
          }
          if (!r) continue;
          const lineKey = `${r[0][0]}#${r[1]}`, prev = best.get(lineKey);
          if (prev && prev.odds >= odd) continue;
          best.set(lineKey, { ...base, market: "detail", fkeys: r[0], selection: r[1], line: r[2], odds: odd,
            label: `${m.n}${rt && per0 !== "row" ? " – " + rt : ""}: ${nm}`, table: m.t,
            push: r[2] !== null && Number.isInteger(r[2]) && /total|tth|tta|spread/.test(r[0][0]) });
        }
      }
    }
    out.push(...best.values());
    return out;
  }

  const betanoOffers = (pages) => pages.flatMap((p) => (p.events || []).flatMap((e) => parseBetano(e, p.sport)));

  // které zápasy otevřít v detailu (body hráčů, střelci, další linie): spárované s Pinnacle, podle limitu, kvóty z cfg.betano.detail
  function betanoTargets(fair, cfg, pages, now) {
    const offers = betanoOffers(pages), have = new Set();
    for (const p of pages) if (p.kind === "event") for (const e of p.events) have.add(`betano:${e.id}`);
    const c2 = { ...cfg, ...((cfg.betano && cfg.betano.detail) || {}) };
    return pickDetails(offers.filter((o) => !have.has(o.match_id)), fair, c2, now).map((t) => ({ sport: t.base.sport, url: t.base.url, name: t.base.name }));
  }

  function betanoScan(fair, cfg, pages) {
    const age = Math.round((Date.now() / 1000 - fair.generated) / 60);
    const empty = { tips: [], all: [], unmatched: [], kambiFiltered: 0, pp: { exact: 0, alt: 0, kalshi: 0, none: 0 }, offers: 0, fair_age_min: age };
    if (cfg.max_fair_age_min && age > cfg.max_fair_age_min)
      return { ...empty, log: [`STARÉ DATA: férové kurzy jsou ${age} min staré (limit ${cfg.max_fair_age_min}) – tipy nevydávám, počkej na další běh fair-odds`] };
    const offers = betanoOffers(pages), log = [];
    const cnt = {};
    for (const p of pages) { const k = `${p.sport}/${p.kind}`; cnt[k] = (cnt[k] || 0) + (p.events || []).length; }
    log.push("Betano " + Object.entries(cnt).map(([k, v]) => `${k} ${v}`).join(", "));
    const res = findValue(offers, fair, cfg, Date.now() / 1000), pp = res.pp;
    log.push(`Betano: ${offers.length} kurzů | body hráčů ${pp.exact} přesně / ${pp.alt} jiná linie / ${pp.kalshi} Kalshi / ${pp.none} bez zdroje`);
    return { ...res, log, offers: offers.length, fair_age_min: age };
  }

  const DEFAULT_CFG = {
    // sázkovky ve skenu (7. 12. 2026): Betano zapnuté, Tipsport dočasně pozastavený (zapnout zpět: tipsport: true)
    books: { tipsport: false, betano: true },
    // Betano: výpis „Nadcházející“ po dnech (dny do hours_ahead) + detail nejlepších spárovaných zápasů (stránka ~1 s)
    betano: { sports: BT_SLUG, detail: { detail_max: 20, detail_max_tennis: 8, detail_quota: { fotbal: 10, hokej: 6, basketbal: 15 }, detail_hours_ahead: 30 } },
    bankroll_czk: 10000, kelly_fraction: 0.25, max_stake_pct: 0.02, min_stake_czk: 20, stake_rounding_czk: 10,
    // hranice EV: Roman chce 3 % všude (28. 11. 2026). Odstupňování podle limitu Pinnacle jde vrátit
    // např. na [{2000: 0.03}, {500: 0.05}], low 0.08, props 0.08.
    ev_tiers: [{ min_limit: 0, min_ev: 0.03 }], min_ev_low: 0.03, min_ev_props: 0.03,
    max_ev: 0.2, max_ev_props: 0.3, min_odds: 1.3, max_odds: 5, max_odds_props: 8,
    hours_ahead: 36, hours_ahead_props: 24, min_minutes_to_start: 10,
    max_fair_age_min: 45, // starší férové kurzy -> žádné tipy (30. 11. 2026: ráno 6 falešných tipů ze 7 h starých dat)
    // detail zápasů: poločasy/třetiny/čtvrtiny, góly týmů, handicapy, rohy, tenisové gamy a sety, fotbalové exotické trhy
    one_per_match: true, detail_concurrency: 5, list_concurrency: 3,
    detail_max: 60, detail_max_tennis: 25, detail_hours_ahead: 30, detail_quota: { fotbal: 15, hokej: 30, basketbal: 30 }, // fotbal z detailu jen dvojitá šance/bez remízy; basket a hokej kvůli bodům hráčů
    // exotické trhy z modelu (btts, přesný výsledek, výsledek+góly, první gól): nejistota modelu -> vyšší práh a ⅛ Kelly
    min_ev_model: 0.05, max_ev_model: 0.3, max_odds_model: 12, kelly_fraction_model: 0.125,
    // odvozené trhy (src D): linie, týmové góly/body, třetiny a čtvrtiny dopočítané z parametrů rozdělení skóre.
    // Pravděpodobnost se kotví na nejbližší vypsanou linii Pinnacle a zkracuje podle vzdálenosti od ní
    // (robustDerived); práh 4 % se počítá už z této konzervativní pravděpodobnosti, ⅛ Kelly.
    // 29. 11. 2026: dřív práh 6 % z holého modelu -> falešné value na linkách 4–7 bodů mimo nabídku Pinnacle.
    min_ev_derived: 0.04, max_ev_derived: 0.25, max_odds_derived: 5, kelly_fraction_derived: 0.125,
    derived_sd_alpha: 0.5, derived_max_sd: 1.0, derived_unanchored_sd: 0.2,
    // body hráčů NBA na jiné linii než Pinnacle: nejvýš 0.5 sd (~3 body), práh 5 %, ⅛ Kelly; až 3 hráči na zápas
    pp_alt_max_sd: 0.5, min_ev_props_derived: 0.05, props_per_match: 3,
    // body hráčů NBA jen z Kalshi (Pinnacle je nemá): méně jistý zdroj -> práh 6 %, ⅛ Kelly
    min_ev_props_kalshi: 0.06, kelly_fraction_kalshi: 0.125,
    // střelci s limitem Pinnacle pod 250 $: práh 5 % místo 3 % (30. 11. 2026)
    scorer_low_limit: 250, min_ev_scorer_low: 0.05,
    match_time_tolerance_min: 20, match_min_score: 0.62, match_min_margin: 0.08, aliases: {},
    // Romanův výběr trhů (30. 11. 2026): basket = vítěz zápasu + body hráčů NBA; hokej = střelci + kanadské body;
    // fotbal = výsledek zápasu (1X2, dvojitá šance, bez remízy) + střelci; tenis = vítěz zápasu, vítěz setu,
    // počet setů a handicap ±1.5 setu (= 2:0/0:2), žádné gamy. Ostatní trhy a šipky se netipují.
    // + navíc (Claude, 30. 11.): hlavní trhy jen přímo z Pinnacle s limitem >= 1000 $ – nejpřesnější férové kurzy:
    //   basket handicap/součet (NBA, Euroliga), fotbal asijský handicap/součet (top ligy), hokej vítěz/handicap/součet
    //   vč. prodloužení i v základní době (NHL). Tenis bez gamů na Romanovo přání.
    focus: {
      basketbal: ["^ml2\\|$", "^player_(points|assists|rebounds)$", { re: "^(spread|total)\\|", min_limit: 1000, direct: true }],
      hokej: ["^scorer$", "^player_points$", { re: "^(ml2|ml3|spread|total)(@6)?\\|", min_limit: 1000, direct: true }],
      fotbal: ["^ml3\\|$", "^dc\\|$", "^dnb\\|$", "^scorer$", { re: "^(spread|total)\\|", min_limit: 1000, direct: true }],
      tenis: ["^ml2(@\\d+)?\\|$", "^total\\|", "^spread\\|-?1\\.5$"],
    },
    // výpisy: ml2 u tenisu a hokeje i kvůli výběru zápasů pro detail (sety, kanadské body)
    sports: {
      basketbal: { tipsport: "Basketbal", markets: { ml2: "WINNER_FINAL_DECISION", total: "ASIAN_TOTAL_MOST_BALANCED_WHOLE_MATCH",
        spread: "ASIAN_HANDICAP_MOST_BALANCED", player_points: "TOTAL_PLAYER" } },
      hokej: { tipsport: "Lední hokej", markets: { ml2: "WINNER_FINAL_DECISION", scorer: "GOAL_SCORERS" } },
      fotbal: { tipsport: "Fotbal", markets: { ml3: "WINNER_WHOLE_MATCH", total: "ASIAN_TOTAL_25", scorer: "GOAL_SCORERS" } },
      tenis: { tipsport: "Tenis", markets: { ml2: "WINNER_WHOLE_MATCH" } },
    },
  };

  return { normalize, nameSimilarity, firstNameClash, ratio, matchEvent, parseOffers, parseDetail, swapKey, entryOf, derivedEntry, dProb, findValue, kelly, ppProb, lookupProp, robustDerived, fetchTipsport, fetchDetails, mkey, scan, startScan,
    pickDetails, requiredEv, betanoExtract, parseBetano, betanoTargets, betanoScan, DEFAULT_CFG };
})();

if (typeof module !== "undefined") module.exports = VB;
