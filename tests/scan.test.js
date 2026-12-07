// node tests/scan.test.js
const assert = require("assert");
const fs = require("fs");
const VB = require("../scan.js");

// 1) shoda s Python implementací párování
const pairs = JSON.parse(fs.readFileSync(process.argv[2] || "/tmp/pairs.json", "utf8"));
for (const [a, b, norm, sim] of pairs) {
  assert.strictEqual(VB.normalize(a), norm, `normalize ${a}`);
  assert.ok(Math.abs(VB.nameSimilarity(a, b) - sim) < 1e-9, `sim ${a}/${b}: js ${VB.nameSimilarity(a, b)} py ${sim}`);
}

// 2) end-to-end na vzorových datech
const now = 1795960000;
const T = new Date((now + 3600 * 3) * 1000).toISOString();
const opp = (type, odd, label) => ({ type, odd, label: label || type, bettingEnabled: true });
const payload = (view, matches, sub) => {
  let tab = { matchView: view, offerCompetitionAnnuals: [{ name: "Liga", matches }] };
  if (sub) tab = { matchView: view, offerCompetitionAnnuals: [], subTabs: [tab] };
  return { offerSuperSports: [{ tabs: [{ matchView: "WINNER_WHOLE_MATCH", offerCompetitionAnnuals: [] }, tab] }] };
};
const tm = (id, h, a, rows) => ({ id, nameFull: `${h} - ${a}`, participantHome: h, participantVisiting: a, dateClosed: T, url: `/x/${id}`, oppRows: rows });
const st = now + 3600 * 3;
const fair = {
  generated: now,
  games: [
    { s: "basketbal", h: "Czech Republic", a: "Belgium", t: st + 300, lg: "FIBA", m: {
      "ml2|": { home: [0.6, "r1"], away: [0.4, "r2"], _l: 3000 },
      "spread|-3.5": { home: [0.52, "r3"], away: [0.48, "r4"], _l: 800 } }, p: [] },
    { s: "hokej", h: "Vegas Golden Knights", a: "Montreal Canadiens", t: st, m: {}, p: [
      { k: "scorer", pl: "Jack Eichel", l: null, lim: 500, o: { yes: [0.425, "p1"], no: [0.575, "p2"] } },
      { k: "scorer", pl: "Mark Stone", l: null, o: { yes: [0.31, "p3"], no: [0.69, "p4"] } }] },
    { s: "fotbal", h: "Arsenal", a: "Chelsea", t: st, m: { "ml3|": { home: [0.5, "f1"], draw: [0.27, "f2"], away: [0.23, "f3"], _l: 10000 } }, p: [] },
  ],
  outrights: [],
  kambi: { fotbal: [{ h: "Arsenal", a: "Chelsea", t: st, m: { "ml3|": { home: 0.45, draw: 0.28, away: 0.27 } } }] },
};
const cfg = { min_minutes_to_start: 10, match_time_tolerance_min: 20, match_min_score: 0.62, match_min_margin: 0.08,
  ev_tiers: [{ min_limit: 2000, min_ev: 0.03 }, { min_limit: 500, min_ev: 0.05 }], min_ev_low: 0.08, min_ev_props: 0.08,
  max_ev: 0.2, max_ev_props: 0.3, min_odds: 1.3, max_odds: 5, max_odds_props: 8,
  bankroll_czk: 10000, kelly_fraction: 0.25, max_stake_pct: 0.02, min_stake_czk: 20, stake_rounding_czk: 10, aliases: {} };
let offers = [];
offers.push(...VB.parseOffers(payload("WINNER_FINAL_DECISION", [tm(1, "Česko", "Belgie", [{ oppsTab: [opp("1", 1.57), opp("2", 2.7)] }])]), "ml2", "WINNER_FINAL_DECISION", "basketbal"));
// Belgie jako domácí (prohozené pořadí) + handicap
offers.push(...VB.parseOffers(payload("ASIAN_HANDICAP_MOST_BALANCED", [tm(2, "Belgie", "Česko", [{ oppsTab: [opp("1", 2.2, "+3.5"), opp("2", 1.7, "-3.5")] }])]), "spread", "ASIAN_HANDICAP_MOST_BALANCED", "basketbal"));
offers.push(...VB.parseOffers(payload("GOAL_SCORERS", [tm(3, "Vegas Golden Knights", "Montreal Canadiens", [
  { playerName: "Eichel Jack", oppsTab: [opp("1", 2.6, "Dá gól"), opp("2", 1.42, "Nedá gól"), opp("1", 8.7, "Dá 2 a více gólů")] },
  { playerName: "Stone Mark", oppsTab: [opp("1", 2.63, "Dá gól"), opp("2", 1.41, "Nedá gól")] }])], true), "scorer", "GOAL_SCORERS", "hokej"));
// fotbal: Arsenal 2.2 vs Pinnacle fér 2.0 (+10 %), ale Kambi fér 2.22 -> filtr zahodí
offers.push(...VB.parseOffers(payload("WINNER_WHOLE_MATCH", [tm(4, "Arsenal", "Chelsea", [{ oppsTab: [opp("1", 2.2), opp("x", 3.4), opp("2", 4.0)] }])]), "ml3", "WINNER_WHOLE_MATCH", "fotbal"));

const res = VB.findValue(offers, fair, cfg, now);
const got = res.tips.map((t) => `${t.market}:${t.player || ""}:${t.selection}`).sort();
assert.deepStrictEqual(got, ["ml2::away", "scorer:Eichel Jack:yes", "spread::home"], JSON.stringify(got));
const bel = res.tips.find((t) => t.market === "ml2");
assert.ok(Math.abs(bel.ev - (0.4 * 2.7 - 1)) < 1e-9);
assert.strictEqual(bel.stake, 110); // f = 0.08/1.7 = 4.7 %, ¼ Kelly = 1.18 % z 10 000 -> 117 -> 110
assert.strictEqual(res.kambiFiltered, 1);
console.log("OK", res.tips.length, "tipů");

// 3) záchranné párování podle jednoho jasného týmu
const c2 = { ...cfg };
const now2 = 1795960000;
const ev = (h, a, dt, lg) => ({ h, a, t: now2 + dt, lg: lg || "", m: {}, p: [] });
const cands = [ev("Mountfield HK", "HC Litvinov", 0), ev("BK Mlada Boleslav", "Ocelari Trinec", -7200), ev("Hearts", "Celtic", 0)];
let r = VB.matchEvent({ home: "Hradec Králové", away: "Litvínov", start_ts: now2 }, cands, c2);
assert.ok(r && r.ev.h === "Mountfield HK", "Hradec");
r = VB.matchEvent({ home: "Heart of Midlothian", away: "Celtic Glasgow", start_ts: now2 }, cands, c2);
assert.ok(r && r.ev.h === "Hearts", "Hearts");
// ženy vs muži ve stejný čas se nespárují
r = VB.matchEvent({ home: "Sparta Praha Ž", away: "Slavia Praha Ž", start_ts: now2, competition: "Ženy" },
  [ev("Sparta Prague", "Slavia Prague", 0, "Czech Republic - First League")], c2);
assert.strictEqual(r, null, "ženy x muži");
// žádný falešný match: jiný tým ve stejném čase
r = VB.matchEvent({ home: "Chicago Blackhawks", away: "Minnesota Wild", start_ts: now2 }, [ev("Chicago Wolves", "Texas Stars", 0)], c2);
assert.strictEqual(r, null, "Chicago Wolves");
console.log("OK záchranné párování");
// Man City chybí na Pinnacle, Man United hraje ve stejný čas -> nesmí se spárovat
r = VB.matchEvent({ home: "Manchester City", away: "Fulham", start_ts: now2 }, [ev("Manchester United", "Everton", 0)], c2);
assert.strictEqual(r, null, "Man City x Man United");
console.log("OK Manchester");
// ženský zápas se spáruje se ženskou ligou
r = VB.matchEvent({ home: "Žabiny Brno Ž", away: "USK Praha Ž", start_ts: now2, competition: "Česká Chance ŽBL, Basketbal - ženy" },
  [ev("BK Zabiny Brno", "ZVVZ USK Prague", 0, "Czech Republic - ZBL Women")], c2);
assert.ok(r && r.ev.h === "BK Zabiny Brno", "Žabiny");
console.log("OK ženy");
r = VB.matchEvent({ home: "Bourges Ž", away: "Villeneuve Ž", start_ts: now2, competition: "Francouzská liga, Basketbal - ženy" },
  [ev("Bourges Basket", "ESB Villeneuve d´Ascq", 0, "France - Ligue Féminine de Basketball")], c2);
assert.ok(r && r.ev.h === "Bourges Basket", "Bourges");
console.log("OK Féminine");
// tenis: shodné jen křestní jméno (Vrbenský Michael x Michael Geerts) se nesmí spárovat záchranou
r = VB.matchEvent({ home: "Petkovic Mika", away: "Vrbenský Michael", start_ts: now2, sport: "tenis" },
  [ev("Michael Geerts", "Jacopo Vasami", 1200, "ATP Challenger Hersonissos - R1")], c2);
assert.strictEqual(r, null, "tenis Michael");
console.log("OK tenis křestní jméno");
// hráči: stejné příjmení, jiné křestní jméno (bratři Protasové) -> nespárovat s Ilyou
assert.ok(VB.firstNameClash("Protas Alexei", "Ilya Protas"), "Protas clash");
assert.ok(!VB.firstNameClash("Protas Alexei", "Aliaksei Protas"), "Aliaksei ok");
assert.ok(!VB.firstNameClash("Peterka John-Jason", "JJ Peterka"), "Peterka ok");
assert.ok(!VB.firstNameClash("Kulich Jiří", "Jiri Kulich"), "Kulich ok");
const protasGame = { s: "hokej", p: [
  { k: "scorer", pl: "Ilya Protas", l: null, lim: 250, o: { yes: [0.23, "pi1"], no: [0.77, "pi2"] } },
  { k: "scorer", pl: "Aliaksei Protas", l: null, lim: 250, o: { yes: [0.1975, "pa1"], no: [0.8025, "pa2"] } }] };
const hProt = VB.lookupProp(protasGame, "scorer", "Protas Alexei", null, "yes", {}, cfg);
assert.ok(!hProt || hProt[1] === "pa1", `Protas -> ${hProt && hProt[3]}`);
console.log("OK Protas");

// 4) odstupňované hranice EV
assert.strictEqual(VB.requiredEv("ml2", 3000, cfg), 0.03);
assert.strictEqual(VB.requiredEv("ml2", 800, cfg), 0.05);
assert.strictEqual(VB.requiredEv("ml2", 200, cfg), 0.08);
assert.strictEqual(VB.requiredEv("ml2", null, cfg), 0.08);
assert.strictEqual(VB.requiredEv("scorer", 50000, cfg), 0.08);
// +4 % projde jen při vysokém limitu
const f2 = JSON.parse(JSON.stringify(fair));
const g0 = f2.games[0];
g0.m["ml2|"] = { home: [0.6, "r1"], away: [0.385, "r2"], _l: 3000 };   // Belgie 2.70 -> EV +3.95 %
let tips = VB.findValue(offers, f2, cfg, now).tips.filter(t => t.market === "ml2");
assert.strictEqual(tips.length, 1, "vysoký limit, +4 %");
assert.strictEqual(tips[0].min_ev, 0.03);
g0.m["ml2|"]._l = 300;
tips = VB.findValue(offers, f2, cfg, now).tips.filter(t => t.market === "ml2");
assert.strictEqual(tips.length, 0, "nízký limit, +4 %");
console.log("OK hranice EV");

// 5) detail zápasu
const cell = (name, odd) => ({ name, odd, active: true });
const box = (name, cells) => ({ name, cells });
const tbl = (id, name, boxes) => ({ eventStatId: id, name, boxes });
const hb = { sport: "hokej", match_id: 77, name: "Minnesota Wild - Chicago Blackhawks", competition: "NHL", home: "Minnesota Wild",
  away: "Chicago Blackhawks", start_ts: st, url: "/x/77", player: null };
const hdet = { eventTables: [
  tbl("WINNER_3W-1/1", "Výsledek zápasu", [box(undefined, [cell("Minnesota Wild", 1.65), cell("Remíza", 4.5), cell("Chicago Blackhawks", 4.02)]),
    box(undefined, [cell("Neprohra Minnesota Wild", 1.2), cell("Nebude remíza", 1.19), cell("Neprohra Chicago Blackhawks", 2.3)])]),
  tbl("WINNER_2W-1/0", "Vítěz zápasu do rozhodnutí", [box(undefined, [cell("Minnesota Wild", 1.35), cell("Chicago Blackhawks", 2.86)])]),
  tbl("ASIAN_TOTAL-1/3", "Počet gólů v 1. třetině", [box(undefined, [cell("Méně než 1.5", 2.03), cell("Více než 1.5", 1.65)])]),
  tbl("TOTAL_PARTICIPANT-1/1", "Počet gólů týmu v zápasu", [box("Chicago Blackhawks", [cell("Méně než 2.5", 1.75), cell("Více než 2.5", 2.4)])]),
  tbl("ASIAN_HANDICAP_2W_HOME-1/1", "Handicap v zápasu", [box(undefined, [cell("Minnesota Wild -1.5", 1.97), cell("Chicago Blackhawks +1.5", 1.75)])]),
  tbl("GOALS_BETWEEN_TIME-1/1", "Góly mezi minutami", [box("Mezi 1. a 5.", [cell("Méně než 0.5", 1.44)])]),
] };
const hp = VB.parseDetail(hdet, hb);
const keys = hp.map((o) => `${o.fkeys[0]}#${o.selection}`);
for (const k of ["ml3@6|#home", "ml3@6|#draw", "dc@6|#x2", "dc@6|#12", "ml2|#away", "total@1|1.5#over", "tta@6|2.5#over", "spread@6|-1.5#home", "spread@6|-1.5#away"])
  assert.ok(keys.includes(k), "chybí " + k + " v " + keys.join(","));
assert.strictEqual(hp.length, 14);
// Pinnacle má Chicago jako domácí -> prohozeno
const hfair = { generated: now, games: [{ s: "hokej", h: "Chicago Blackhawks", a: "Minnesota Wild", t: st, m: {
  "ml2|": { home: [0.3, "a1"], away: [0.7, "a2"], _l: 3000 },
  "ml3@6|": { home: [0.2, "b1"], draw: [0.22, "b2"], away: [0.58, "b3"], _l: 1500 },
  "total@1|1.5": { over: [0.5, "c1"], under: [0.5, "c2"], _l: 500 },
  "tth@6|2.5": { over: [0.45, "d1"], under: [0.55, "d2"], _l: 400 },
  "spread@6|1.5": { home: [0.6, "e1"], away: [0.4, "e2"], _l: 800 } }, p: [] }] };
const cfgD = { ...cfg, ev_tiers: [{ min_limit: 0, min_ev: 0.03 }], min_ev_low: 0.03 };
const hres = VB.findValue(hp, hfair, cfgD, now).tips;
const hk = hres.map((t) => `${t.label.split(":").pop().trim()}@${t.odds}`).sort();
// total 1.5 přes 1.65 a pod 2.03 (fér 2.0) -> +1.5 % ne; Chicago přes 2.5 góly 2.4 vs fér 0.45 -> +8 %; dc x2 2.3 vs 0.42 -> -3 %
// handicap: Minnesota -1.5 = Pinnacle away -1.5 (0.4) @1.97 -> -21 %; Chicago +1.5 = home +1.5 (0.6) @1.75 -> +5 %
assert.deepStrictEqual(hk, ["Chicago Blackhawks +1.5@1.75", "Více než 2.5@2.4"], JSON.stringify(hk));
const tt = hres.find((t) => t.odds === 2.4);
assert.strictEqual(tt.ref, "d1");
console.log("OK detail hokej");

// fotbal: dvojitá šance z 1X2, model trhy, deduplikace s výpisem
const fb = { sport: "fotbal", match_id: 4, name: "Arsenal - Chelsea", competition: "PL", home: "Arsenal", away: "Chelsea", start_ts: st, url: "/x/4", player: null };
const fdet = { eventTables: [
  tbl("WINNER_3W-1/1", "Výsledek zápasu", [box(undefined, [cell("Arsenal", 2.2), cell("Remíza", 3.4), cell("Chelsea", 4.0)]),
    box(undefined, [cell("Neprohra Arsenal", 1.45), cell("Nebude remíza", 1.3), cell("Neprohra Chelsea", 1.9)])]),
  tbl("DRAW_NO_BET-1/1", "Bez remízy", [box(undefined, [cell("Arsenal", 1.75), cell("Chelsea", 3.3)])]),
  tbl("BOTH_SHOOTS_X_GOALS-1/1", "Každý tým dá", [box("1 a více gólů", [cell("Ano", 2.1), cell("Ne", 1.7)])]),
  tbl("EXACT_RESULT-1/1", "Přesný výsledek", [box(undefined, [cell("1:1", 6.0), cell("2:0", 9.5)])]),
  tbl("MATCH_BET_AND_TOTALS-1/1", "Výsledek a góly", [box(undefined, [cell("Arsenal a Více než 2.5", 4.2), cell("Remíza a Méně než 2.5", 5.5)])]),
  tbl("Xth_GOAL-1/1", "Kdo dá", [box("1. gól", [cell("Arsenal", 1.8), cell("Nikdo", 12), cell("Chelsea", 2.6)])]),
] };
const fp = VB.parseDetail(fdet, fb);
assert.ok(fp.some((o) => o.fkeys[0] === "mbt|2.5" && o.selection === "home_over"));
assert.ok(fp.some((o) => o.fkeys[0] === "fg|" && o.selection === "none"));
const ffair = { generated: now, games: [{ s: "fotbal", h: "Arsenal", a: "Chelsea", t: st, m: {
  "ml3|": { home: [0.5, "f1"], draw: [0.27, "f2"], away: [0.23, "f3"], _l: 10000 },
  "btts|": { yes: [0.52, "x1"], no: [0.48, "x2"], _l: 10000, _src: "M" },
  "cs|": { "1:1": [0.12, "x3"], "2:0": [0.09, "x4"], _l: 10000, _src: "M" } }, p: [] }] };
const lst = VB.parseOffers(payload("WINNER_WHOLE_MATCH", [tm(4, "Arsenal", "Chelsea", [{ oppsTab: [opp("1", 2.2), opp("x", 3.4), opp("2", 4.0)] }])]), "ml3", "WINNER_WHOLE_MATCH", "fotbal");
const fres = VB.findValue([...lst, ...fp], ffair, { ...cfgD, max_odds_model: 12, min_ev_model: 0.05, kelly_fraction_model: 0.125 }, now).tips;
const fk2 = fres.map((t) => `${t.market}:${t.selection}@${t.odds}`).sort();
// Arsenal 2.2 vs 0.5 -> +10 % (jen jednou, z výpisu); 1x 1.45 vs 0.77 -> +11.7 %; DNB Arsenal 1.75 vs 0.685 -> +19.9 %;
// DNB Chelsea 3.3 vs 0.315 -> +4 %; btts ano 2.1 vs 0.52 -> +9.2 % (model, >5 %); 1:1 6.0 vs 0.12 -> -28 %; 2:0 9.5 vs 0.09 -> -14.5 %
assert.deepStrictEqual(fk2, ["detail:1x@1.45", "detail:away@3.3", "detail:home@1.75", "detail:yes@2.1", "ml3:home@2.2"], JSON.stringify(fk2));
const dcT = fres.find((t) => t.selection === "1x");
assert.strictEqual(dcT.ref, "d:sum:f1,f2");
const bt = fres.find((t) => t.selection === "yes");
assert.strictEqual(bt.src, "M");
assert.strictEqual(bt.min_ev, 0.05);
console.log("OK detail fotbal");

// tenis: gamy (g_) a sety
const tb = { sport: "tenis", match_id: 9, name: "Faurel T. - Duran T.", competition: "ATP", home: "Faurel T.", away: "Duran T.", start_ts: st, url: "/x/9", player: null };
const tdet = { eventTables: [
  tbl("WINNER_2W-1/1", "Vítěz zápasu", [box(undefined, [cell("T.Faurel", 1.57), cell("T.Duran", 2.39)])]),
  tbl("WINNER_2W-1/s", "Vítěz 1. setu", [box(undefined, [cell("T.Faurel", 1.59), cell("T.Duran", 2.21)])]),
  tbl("ASIAN_TOTAL-1/1", "Počet gamů", [box(undefined, [cell("Méně než 21.5", 1.9), cell("Více než 21.5", 1.9)])]),
  tbl("ASIAN_HANDICAP_2W_HOME-1/1", "Handicap gamy", [box(undefined, [cell("T.Faurel -3.5", 2.05), cell("T.Duran +3.5", 1.67)]),
    box(undefined, [cell("T.Faurel +1.5", 1.44), cell("T.Duran -1.5", 2.6)])]),
  tbl("TOTAL_PARTICIPANT-1/0", "Vyhrané sety", [box("T.Faurel", [cell("Méně než 0.5", 4.0)])]),
  tbl("TOTAL_NUMBER_OF_SETS-2/v", "Počet setů", [box(undefined, [cell("Méně než 2.5", 1.53), cell("Více než 2.5", 2.3)])]),
  tbl("EXACT_RESULT-2/v", "Přesný výsledek", [box(undefined, [cell("2:0", 2.37), cell("2:1", 3.9)]), box(undefined, [cell("0:2", 4.02)])]),
] };
const tp = VB.parseDetail(tdet, tb).map((o) => `${o.fkeys.join("/")}#${o.selection}`);
for (const k of ["ml2|#home", "ml2@1|#away", "g_total|21.5#over", "g_spread|-3.5#home", "g_spread|1.5#home", "total|2.5#over", "spread|-1.5#home", "spread|1.5#away"])
  assert.ok(tp.includes(k), "tenis chybí " + k + " v " + tp.join(","));
// handicap v gamech se nesmí párovat s handicapem v setech (Pinnacle hlavní zápas: spread ±1.5 = sety)
assert.ok(!tp.some((k) => k.includes("/")), "gamy nesmí mít záložní klíč v setech: " + tp.join(","));
const hcpG = VB.parseDetail(tdet, tb).filter((o) => o.table.startsWith("ASIAN_HANDICAP"));
assert.ok(hcpG.length === 4 && hcpG.every((o) => o.fkeys.every((k) => k.startsWith("g_"))), "handicap gamy jen g_");
// celá cesta: v fair jen handicap v setech (spread|1.5) a gamy bez linie +1.5 -> žádný tip na Faurel +1.5 gamu
const tfair = { generated: now, games: [{ s: "tenis", h: "T. Faurel", a: "T. Duran", t: st, lg: "ATP", m: {
  "spread|1.5": { home: [0.75, "m:9:spread:1.5:home"], away: [0.25, "m:9:spread:1.5:away"], _l: 50 },
  "g_spread|-1.5": { home: [0.5, "m:9g:g_spread|-1.5:home"], away: [0.5, "m:9g:g_spread|-1.5:away"], _l: 50 } }, p: [] }] };
const tv = VB.findValue(VB.parseDetail(tdet, tb), tfair, { ...cfg }, now);
assert.ok(!tv.tips.some((t) => t.label && t.label.includes("Faurel +1.5")), "Faurel +1.5 gamu nesmí dostat férový kurz ze setů");
assert.ok(!tp.some((k) => k.startsWith("tth")), "vyhrané sety se nesmí brát");
// prohození klíčů
assert.deepStrictEqual(VB.swapKey("mbt|2.5", "home_over"), ["mbt|2.5", "away_over"]);
assert.deepStrictEqual(VB.swapKey("c_tth@1|4.5", "over"), ["c_tta@1|4.5", "over"]);
assert.deepStrictEqual(VB.swapKey("g_spread|-3.5", "home"), ["g_spread|3.5", "away"]);
assert.deepStrictEqual(VB.swapKey("cs|", "2:0"), ["cs|", "0:2"]);
assert.deepStrictEqual(VB.swapKey("dc@6|", "1x"), ["dc@6|", "x2"]);
console.log("OK detail tenis");

// 6) jeden tip na zápas + příznak pohybu
hfair.games[0].m["tth@6|2.5"]._mv = { over: 0.04 };
const one = VB.findValue(hp, hfair, { ...cfgD, one_per_match: true }, now);
assert.strictEqual(one.tips.length, 1);
assert.strictEqual(one.tips[0].odds, 2.4);
assert.strictEqual(one.tips[0].mv, 0.04);
assert.strictEqual(one.tips[0].also.length, 1);
assert.strictEqual(one.all.length, 2);
console.log("OK jeden tip na zápas");

// 3) odvozené trhy: JS musí dávat stejné pravděpodobnosti jako fair/dmath.py
{
  const D = JSON.parse(fs.readFileSync(__dirname + "/derived_cases.json", "utf8"));
  let n = 0;
  for (const [gk, tag, mk, line, sel, p] of D.cases) {
    const par = JSON.parse(JSON.stringify(D.params[gk][tag]));
    const got = VB.dProb(par, mk, line, sel);
    if (p === null) assert.ok(got === null || got === undefined, `${gk}${tag} ${mk}|${line} ${sel}: čekám null, mám ${got}`);
    else assert.ok(Math.abs(got - p) < 2e-6, `${gk}${tag} ${mk}|${line} ${sel}: js ${got} py ${p}`);
    n++;
  }
  // end-to-end: Tipsport má týmové góly ve 2. třetině, Pinnacle ne -> tip ze zdroje D (práh 6 %, ⅛ Kelly)
  const d = D.params.hokej0, par2 = d["@2"];
  const pOver = VB.dProb(JSON.parse(JSON.stringify(par2)), "tth", "0.5", "over");
  const g = { s: "hokej", h: "Sparta Praha", a: "Kometa Brno", t: st, lg: "Extraliga", m: { "ml2|": { home: [0.55, "m:9:ml2|:home"], away: [0.45, "m:9:ml2|:away"], _l: 1000 } }, p: [], d };
  const base = { sport: "hokej", match_id: 77, name: "Sparta - Kometa", competition: "Extraliga", home: "Sparta Praha", away: "Kometa Brno", start_ts: st, url: "", player: null };
  const mk = (odds, sel) => ({ ...base, market: "detail", fkeys: ["tth@2|0.5"], selection: sel, line: 0.5, odds, label: "2. třetina – góly domácích", push: false });
  const good = +(1 / pOver * 1.08).toFixed(2), weak = +(1 / pOver * 1.04).toFixed(2);
  const c2 = { ...cfg, min_ev_derived: 0.06, kelly_fraction_derived: 0.125, max_odds_derived: 5, max_ev_derived: 0.25, one_per_match: false };
  let r = VB.findValue([mk(good, "over")], { generated: now, games: [g], outrights: [] }, c2, now);
  assert.strictEqual(r.tips.length, 1, "odvozený tip");
  assert.strictEqual(r.tips[0].src, "D");
  assert.ok(r.tips[0].ref.startsWith(`n:dp:${d.id}@2:tth:0.5:over`), r.tips[0].ref);
  r = VB.findValue([mk(weak, "over")], { generated: now, games: [g], outrights: [] }, c2, now);
  assert.strictEqual(r.tips.length, 0, "4 % u odvozeného trhu nestačí");
  // přímý kurz Pinnacle má přednost před odvozeným
  const g2 = { ...g, m: { ...g.m, "tth@2|0.5": { over: [0.5, "m:9:x:over"], under: [0.5, "m:9:x:under"], _l: 500 } } };
  r = VB.findValue([mk(2.2, "over")], { generated: now, games: [g2], outrights: [] }, c2, now);
  assert.strictEqual(r.tips.length, 1); assert.strictEqual(r.tips[0].src, "P");

  // robustDerived (29. 11. 2026): basket – linie daleko od nabídky Pinnacle se nesmí brát z holého modelu
  const cfgR = { ...VB.DEFAULT_CFG, ...cfg, one_per_match: false, focus: null };
  const M = [20.51, 9.276], nc = (x) => 0.5 * (1 + erfJs(x / Math.SQRT2));
  function erfJs(x) { const s = x < 0 ? -1 : 1, t = 1 / (1 + 0.3275911 * Math.abs(x));
    return s * (1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)); }
  const bm = {};
  for (let L = -17.5; L >= -22.5; L -= 0.5) { const ph = 1 - nc((-L - M[0]) / M[1]); bm[`spread|${L}`] = { home: [ph, "r"], away: [1 - ph, "r"], _l: 250 }; }
  const gb = { s: "basketbal", h: "France", a: "Sweden", t: st, lg: "FIBA", m: bm, p: [],
    d: { id: "1", "": { t: "N", T: [164.8, 13.38], M, H: [92.65, 8.14], A: [72.14, 8.14], l: 250 } } };
  const bb = { sport: "basketbal", match_id: 88, name: "Francie - Švédsko", competition: "FIBA", home: "France", away: "Sweden", start_ts: st, url: "", player: null };
  const bo = (L, odds) => ({ ...bb, market: "detail", fkeys: [`spread|${-L}`], selection: "away", line: -L, odds, label: `Švédsko +${L}`, push: false });
  const fb = { generated: now, games: [gb], outrights: [] };
  // +27.5 @1.40: holý model 8.4 % EV, ale 5 bodů (0.54 sd) za nabídkou Pinnacle -> pod prahem
  r = VB.findValue([bo(27.5, 1.4)], fb, cfgR, now);
  assert.strictEqual(r.tips.length, 0, "Švédsko +27.5 nesmí projít");
  // +23.5 @1.75: 1 bod za nabídkou -> projde, EV nižší než z holého modelu
  r = VB.findValue([bo(23.5, 1.75)], fb, cfgR, now);
  assert.strictEqual(r.tips.length, 1, "Švédsko +23.5 @1.75 má projít");
  assert.ok(r.tips[0].ev < r.tips[0].d.p_model * 1.75 - 1 && r.tips[0].d.anchor === "spread|-22.5", JSON.stringify(r.tips[0].d));
  // přes 1 sd od nabídky Pinnacle se netipuje vůbec
  r = VB.findValue([bo(33.5, 1.2)], fb, { ...cfgR, min_ev_derived: -1 }, now);
  assert.strictEqual(r.all.length, 0, "linie 11 bodů mimo nabídku");

  // hokej – skutečný Zug–Ambri 29. 11.: model u nízkých součtů nadhodnocuje (linie 5: 45.9 % vs Pinnacle 44.4 %)
  const ZA = JSON.parse(fs.readFileSync(__dirname + "/data/zug_ambri_2026-11-29.json", "utf8"));
  const gz = { s: "hokej", h: "EV Zug", a: "HC Ambri-Piotta", t: st, lg: "NL", m: ZA.m, p: [], d: ZA.d };
  const zo = { sport: "hokej", match_id: 89, name: "Zug - Ambri", competition: "NL", home: "EV Zug", away: "HC Ambri-Piotta", start_ts: st, url: "", player: null,
    market: "detail", fkeys: ["total|4.5"], selection: "under", line: 4.5, odds: 3.31, label: "Počet gólů do rozhodnutí: Méně než 4.5", push: false };
  r = VB.findValue([zo], { generated: now, games: [gz], outrights: [] }, { ...cfgR, min_ev_derived: -1 }, now);
  assert.strictEqual(r.all.length, 1);
  const zd = r.all[0].d;
  assert.ok(zd.anchor === "total@6|5" && Math.abs(zd.resid - 0.0154) < 0.002, JSON.stringify(zd));
  assert.ok(r.all[0].ev < 0, "Zug pod 4.5 @3.31 nemá value: " + r.all[0].ev);
  console.log("OK odvozené trhy", n, "případů + kotva a vzdálenost");

  // body hráčů NBA na jiné linii (Dillon Brooks 29. 11.: Pinnacle 15.5 over 49.1 %)
  assert.ok(Math.abs(VB.ppProb(15.5, 0.49104, 15.5, "over") - 0.49104) < 1e-6, "ppProb na linii Pinnacle = Pinnacle");
  assert.ok(Math.abs(VB.ppProb(15.5, 0.49104, 17.5, "under") - 0.6350285) < 1e-5, "ppProb shodně s Pythonem");
  const pl = (name, l, po) => ({ k: "player_points", pl: name, l, lim: 250, o: { over: [po, `p:500:${l}1`], under: [1 - po, `p:500:${l}2`] } });
  const gn = { s: "basketbal", h: "Utah Jazz", a: "Phoenix Suns", t: st, lg: "NBA", m: { "ml2|": { home: [0.4, "x"], away: [0.6, "y"], _l: 1000 } },
    p: [pl("Dillon Brooks", 15.5, 0.49104), pl("Devin Booker", 26.5, 0.5), pl("Lauri Markkanen", 24.5, 0.5), pl("Keyonte George", 18.5, 0.5)] };
  const nb = { sport: "basketbal", match_id: 90, name: "Utah - Phoenix", competition: "NBA", home: "Utah Jazz", away: "Phoenix Suns", start_ts: st, url: "" };
  const po = (player, line, sel, odds) => ({ ...nb, market: "player_points", player, line, selection: sel, odds });
  const fn = { generated: now, games: [gn], outrights: [] };
  const cfgP = { ...VB.DEFAULT_CFG, ...cfg, one_per_match: true, focus: null };
  // jiná linie o 2 body: zdroj D, ref n:pp, EV z konzervativní pravděpodobnosti
  r = VB.findValue([po("Brooks Dillon", 17.5, "under", 1.75)], fn, cfgP, now);
  assert.strictEqual(r.tips.length, 1, "Brooks pod 17.5 @1.75");
  assert.strictEqual(r.tips[0].src, "D");
  assert.strictEqual(r.tips[0].ref, "n:pp:500:15.51:15.5:17.5:under");
  assert.ok(r.tips[0].prob < VB.ppProb(15.5, 0.49104, 17.5, "under"), "pojistka snižuje pravděpodobnost");
  assert.deepStrictEqual(r.pp, { exact: 0, alt: 1, kalshi: 0, none: 0 });
  // 6 bodů od linie (~1 sd) -> nebere se
  r = VB.findValue([po("Brooks Dillon", 21.5, "under", 1.3)], fn, { ...cfgP, min_ev_props_derived: -1 }, now);
  assert.strictEqual(r.all.length, 0, "Brooks 21.5 je moc daleko");
  // přesná linie dál ze zdroje P
  r = VB.findValue([po("Brooks Dillon", 15.5, "over", 2.2)], fn, cfgP, now);
  assert.strictEqual(r.tips[0].src, "P");
  // jeden zápas: tip na zápas + až 3 hráči (každý zvlášť), čtvrtý hráč vypadne
  const many = [po("Brooks Dillon", 15.5, "over", 2.3), po("Booker Devin", 26.5, "over", 2.3), po("Markkanen Lauri", 24.5, "over", 2.25),
    po("George Keyonte", 18.5, "over", 2.2), { ...nb, market: "ml2", line: null, selection: "home", odds: 2.7 }];
  r = VB.findValue(many, fn, cfgP, now);
  assert.strictEqual(r.tips.filter((t) => t.market === "player_points").length, 3, "3 hráči na zápas");
  assert.strictEqual(r.tips.filter((t) => t.market === "ml2").length, 1, "trh zápasu zvlášť");
  // detail NBA zápasu (Tipsport 29. 11.): body hráčů jen v detailu – hlavní linie + milníky "N+"
  const ndet = { eventTables: [
    { eventStatId: "TOTAL_PLAYER-1/0", name: "Počet bodů střelce v zápasu včetně prodloužení", boxes: [
      { name: "Brooks Dillon", cells: [{ name: "Méně než 16.5", odd: 1.84, active: true }, { name: "Více než 16.5", odd: 1.84, active: true }] }] },
    { eventStatId: "TOTAL_PLAYER_INTERVAL-1/0", name: "Milníky počtu bodů Brooks Dillon včetně prodloužení", boxes: [
      { nameVisible: false, cells: [{ name: "10+", odd: 1.2, active: true }, { name: "17+", odd: 1.9, active: true }, { name: "20+", odd: 2.9, active: true }] }] },
  ] };
  const nd = VB.parseDetail(ndet, { ...nb, player: null }).filter((o) => o.market === "player_points");
  const ndk = nd.map((o) => `${o.player}|${o.selection}|${o.line}@${o.odds}`).sort();
  assert.deepStrictEqual(ndk, ["Brooks Dillon|over|16.5@1.9", "Brooks Dillon|over|19.5@2.9", "Brooks Dillon|over|9.5@1.2", "Brooks Dillon|under|16.5@1.84"], JSON.stringify(ndk));
  // obě strany téže linie se posuzují zvlášť (dřív "méně" vypadlo jako duplicita "více")
  r = VB.findValue([po("Brooks Dillon", 15.5, "over", 1.5), po("Brooks Dillon", 15.5, "under", 2.3)], fn, cfgP, now);
  assert.ok(r.tips.some((t) => t.selection === "under"), "under 15.5 @2.3 je value: " + JSON.stringify(r.tips.map((t) => t.selection)));
  // Kalshi (src K): hráč, kterého Pinnacle nemá; přesná linie, práh 6 %, ⅛ Kelly; Pinnacle má na stejné linii přednost
  const gk = { ...gn, p: [...gn.p, { k: "player_points", pl: "Kyle Filipowski", l: 14.5, lim: null, src: "K", o: { over: [0.5, "k:T1:yes"], under: [0.5, "k:T1:no"] } },
    { k: "player_points", pl: "Dillon Brooks", l: 15.5, lim: null, src: "K", o: { over: [0.4, "k:T2:yes"], under: [0.6, "k:T2:no"] } }] };
  const fk2 = { generated: now, games: [gk], outrights: [] };
  r = VB.findValue([po("Filipowski Kyle", 14.5, "over", 2.2)], fk2, cfgP, now);
  assert.strictEqual(r.tips.length, 1); assert.strictEqual(r.tips[0].src, "K"); assert.strictEqual(r.tips[0].ref, "k:T1:yes");
  assert.strictEqual(r.tips[0].stake, VB.kelly(0.5, 2.2, cfgP, 0.125));
  r = VB.findValue([po("Filipowski Kyle", 14.5, "over", 2.08)], fk2, cfgP, now);
  assert.strictEqual(r.tips.length, 0, "4 % u Kalshi nestačí");
  r = VB.findValue([po("Brooks Dillon", 15.5, "over", 2.2)], fk2, cfgP, now);
  assert.strictEqual(r.tips[0].src, "P", "Pinnacle má přednost před Kalshi");
  r = VB.findValue([po("Filipowski Kyle", 16.5, "over", 3)], fk2, { ...cfgP, min_ev_props_derived: -1 }, now);
  assert.strictEqual(r.all.length, 0, "z Kalshi se jiné linie nedopočítávají");
  console.log("OK body hráčů NBA");

  // NHL kanadské body a asistence (Tipsport detail 30. 11.): "Získá bod"/"Nezíská bod" = 0.5; jen přesná linie Pinnacle
  const hdet = { eventTables: [
    { eventStatId: "TOTAL_PLAYER_POINTS-1/0", name: "Počet kanadských bodů hráče v zápasu včetně prodloužení", boxes: [
      { name: "Forsberg Filip", cells: [{ name: "Získá bod", odd: 1.62, active: true }, { name: "Nezíská bod", odd: 2.2, active: true }] }] },
    { eventStatId: "TOTAL_ASSIST_PLAYER-1/0", name: "Počet asistencí hráče v zápasu včetně prodloužení", boxes: [
      { name: "Josi Roman", cells: [{ name: "Méně než 0.5", odd: 1.94, active: true }, { name: "Více než 0.5", odd: 1.85, active: true }] }] },
  ] };
  const hb = { sport: "hokej", match_id: 95, name: "Nashville Predators - Ottawa Senators", competition: "NHL", home: "Nashville Predators", away: "Ottawa Senators", start_ts: st, url: "", player: null };
  const hd = VB.parseDetail(hdet, hb).filter((o) => o.market.startsWith("player_"));
  assert.deepStrictEqual(hd.map((o) => `${o.market}|${o.player}|${o.selection}|${o.line}`).sort(),
    ["player_assists|Josi Roman|over|0.5", "player_assists|Josi Roman|under|0.5", "player_points|Forsberg Filip|over|0.5", "player_points|Forsberg Filip|under|0.5"]);
  const hg = { s: "hokej", h: "Nashville Predators", a: "Ottawa Senators", t: st, lg: "NHL", m: { "ml2|": { home: [0.5, "a"], away: [0.5, "b"], _l: 1000 } },
    p: [{ k: "player_points", pl: "Filip Forsberg", l: 0.5, lim: 250, o: { over: [0.66, "p:7:1"], under: [0.34, "p:7:2"] } },
        { k: "player_assists", pl: "Roman Josi", l: 0.5, lim: 250, o: { over: [0.5, "p:8:1"], under: [0.5, "p:8:2"] } }] };
  r = VB.findValue(hd, { generated: now, games: [hg], outrights: [] }, { ...VB.DEFAULT_CFG, ...cfg, one_per_match: false, min_ev_props: 0.03, focus: null }, now);
  const hk = r.all.map((t) => `${t.market}|${t.selection}|${t.src}|${(t.ev * 100).toFixed(1)}`).sort();
  // Forsberg získá bod 1.62 × 0.66 = +6.9 %; Josi asistence ano 1.85 × 0.5 = −7.5 %, ne 1.94 × 0.5 = −3 % -> nic
  assert.deepStrictEqual(hk, ["player_points|over|P|6.9"], JSON.stringify(hk));
  // hokejová jiná linie (1.5) se nedopočítává
  r = VB.findValue([{ ...hb, market: "player_points", player: "Forsberg Filip", line: 1.5, selection: "under", odds: 1.5 }], { generated: now, games: [hg], outrights: [] },
    { ...VB.DEFAULT_CFG, ...cfg, min_ev_props_derived: -1, focus: null }, now);
  assert.strictEqual(r.all.length, 0, "hokej jiná linie");
  console.log("OK NHL body a asistence hráčů");

  // výpis: zápasy s živými sázkami (inLive) se nesmí zahodit – je to NBA, NHL, top fotbal (dřív skener NBA vůbec neviděl)
  const lvo = VB.parseOffers(payload("WINNER_FINAL_DECISION", [{ ...tm(91, "New York Knicks", "Atlanta Hawks", [{ oppsTab: [opp("1", 1.39, "New York Knicks"), opp("2", 2.98, "Atlanta Hawks")] }]), inLive: true }]),
    "ml2", "WINNER_FINAL_DECISION", "basketbal");
  assert.strictEqual(lvo.length, 2, "inLive zápas ve výpisu: " + JSON.stringify(lvo));
  console.log("OK výpis bere i zápasy s živými sázkami");
}

// výběr trhů (cfg.focus, 30. 11. 2026): jen vítěz zápasu / sety v tenise, ne gamy; šipky a hokejový vítěz ne
{
  const now2 = 1795960000, st2 = now2 + 3 * 3600;
  const g = (s, h, a, m, p = []) => ({ s, h, a, t: st2, lg: "L", m, p });
  const fair2 = { generated: now2, outrights: [], games: [
    g("tenis", "Alpha", "Beta", { "ml2|": { home: [0.5, "t1"], away: [0.5, "t2"], _l: 500 }, "ml2@1|": { home: [0.5, "t3"], away: [0.5, "t4"], _l: 500 },
      "spread|-1.5": { home: [0.3, "t5"], away: [0.7, "t6"], _l: 500 }, "g_total|22.5": { over: [0.5, "t7"], under: [0.5, "t8"], _l: 500 } }),
    g("hokej", "Gamma", "Delta", { "ml2|": { home: [0.5, "h1"], away: [0.5, "h2"], _l: 500 } },
      [{ k: "scorer", pl: "John Smith", l: null, lim: 500, o: { yes: [0.4, "h3"], no: [0.6, "h4"] } }]),
    g("šipky", "Eps", "Zeta", { "ml2|": { home: [0.5, "s1"], away: [0.5, "s2"], _l: 500 } }),
  ] };
  const b = (sport, h, a, id) => ({ sport, match_id: id, name: `${h} - ${a}`, competition: "L", home: h, away: a, start_ts: st2, url: "", player: null });
  const det = (base, k, sel, line) => ({ ...base, market: "detail", fkeys: [k], selection: sel, line, odds: 2.2, label: k });
  const tb = b("tenis", "Alpha", "Beta", 1), hb = b("hokej", "Gamma", "Delta", 2), sb = b("šipky", "Eps", "Zeta", 3);
  const offers2 = [
    { ...tb, market: "ml2", line: null, selection: "home", odds: 2.2 },
    det(tb, "ml2@1|", "home", null), { ...det({ ...tb, match_id: 11 }, "spread|-1.5", "home", -1.5), odds: 3.6 }, det({ ...tb, match_id: 12 }, "g_total|22.5", "over", 22.5),
    { ...hb, market: "ml2", line: null, selection: "home", odds: 2.2 },
    { ...hb, match_id: 21, market: "scorer", line: null, selection: "yes", player: "Smith John", odds: 2.8 },
    { ...sb, market: "ml2", line: null, selection: "home", odds: 2.2 },
  ];
  const c = { ...VB.DEFAULT_CFG, one_per_match: false, max_odds: 5 };
  const got = VB.findValue(offers2, fair2, c, now2).all.map((t) => `${t.sport}:${t.market === "detail" ? t.fkeys[0] : t.market}`).sort();
  assert.deepStrictEqual(got, ["hokej:scorer", "tenis:ml2", "tenis:ml2@1|", "tenis:spread|-1.5"], JSON.stringify(got));
  const all = VB.findValue(offers2, fair2, { ...c, focus: null }, now2).all.length;
  assert.strictEqual(all, 7, "bez focus všechny trhy");
  console.log("OK výběr trhů (focus)");
}

// basket: handicap/součet jen přímo z Pinnacle s limitem >= 1000 $
{
  const now3 = 1795960000, st3 = now3 + 3 * 3600;
  const mkg = (h, a, lim) => ({ s: "basketbal", h, a, t: st3, lg: "NBA", p: [], m: {
    "spread|-5.5": { home: [0.5, "b1"], away: [0.5, "b2"], _l: lim }, "total|220.5": { over: [0.5, "b3"], under: [0.5, "b4"], _l: lim } } });
  const fair3 = { generated: now3, outrights: [], games: [mkg("Boston Celtics", "Miami Heat", 2000), mkg("Utah Jazz", "Sacramento Kings", 500)] };
  const bo = (h, a, id, market, line, sel) => ({ sport: "basketbal", match_id: id, name: `${h} - ${a}`, competition: "NBA", home: h, away: a,
    start_ts: st3, url: "", player: null, market, line, selection: sel, odds: 2.1 });
  const offs = [bo("Boston Celtics", "Miami Heat", 1, "spread", -5.5, "home"), bo("Boston Celtics", "Miami Heat", 1, "total", 220.5, "over"),
    bo("Utah Jazz", "Sacramento Kings", 2, "spread", -5.5, "home"),
    bo("Boston Celtics", "Miami Heat", 1, "spread", -7.5, "home")]; // linie mimo Pinnacle -> odvozená (D) -> ne
  const fb = { ...fair3, games: fair3.games.map((g) => ({ ...g, d: { id: "x", "": { t: "N", T: [220.5, 13], M: [5.5, 12], H: [113, 8], A: [107.5, 8], l: g.m["spread|-5.5"]._l } } })) };
  const r3 = VB.findValue(offs, fb, { ...VB.DEFAULT_CFG, one_per_match: false, min_ev_derived: -1 }, now3).all.map((t) => `${t.match_id}:${t.market}|${t.line}|${t.src}`).sort();
  assert.deepStrictEqual(r3, ["1:spread|-5.5|P", "1:total|220.5|P"], JSON.stringify(r3));
  console.log("OK basket handicap/součet jen s limitem >= 1000 a přímo z Pinnacle");
}

// staré férové kurzy -> žádné tipy, Tipsport se vůbec nenačítá
(async () => {
  const old = { generated: Date.now() / 1000 - 60 * 60, games: [], outrights: [] };
  const r = await VB.scan(old, VB.DEFAULT_CFG, null);
  assert.strictEqual(r.tips.length, 0);
  assert.ok(/^STARÉ DATA/.test(r.log[r.log.length - 1]), r.log.join("|"));
  console.log("OK staré férové kurzy blokují tipy");
})();

// střelci: Kalshi = zdroj K (práh 6 %), Pinnacle s limitem < 250 $ práh 5 %; NHL hlavní trhy jen s limitem >= 1000 $
{
  const n4 = 1795960000, s4 = n4 + 3 * 3600;
  const fair4 = { generated: n4, outrights: [], games: [
    { s: "hokej", h: "Boston Bruins", a: "Florida Panthers", t: s4, lg: "NHL", m: { "ml2|": { home: [0.5, "x1"], away: [0.5, "x2"], _l: 1875 } }, p: [
      { k: "scorer", pl: "David Pastrnak", l: null, lim: null, src: "K", o: { yes: [0.4, "k:A:yes"], no: [0.6, "k:A:no"] } }] },
    { s: "fotbal", h: "Getafe", a: "Alaves", t: s4, lg: "La Liga", m: {}, p: [
      { k: "scorer", pl: "Borja Mayoral", l: null, lim: 100, o: { yes: [0.3, "p:1"], no: [0.7, "p:2"] } }] }] };
  const ob = (sport, h, a, id, extra) => ({ sport, match_id: id, name: `${h} - ${a}`, competition: "L", home: h, away: a, start_ts: s4, url: "", player: null, ...extra });
  const run = (odds) => VB.findValue([
    ob("hokej", "Boston Bruins", "Florida Panthers", 1, { market: "scorer", line: null, selection: "yes", player: "Pastrnak David", odds: odds[0] }),
    ob("fotbal", "Getafe", "Alaves", 2, { market: "scorer", line: null, selection: "yes", player: "Mayoral Borja", odds: odds[1] }),
    ob("hokej", "Boston Bruins", "Florida Panthers", 3, { market: "ml2", line: null, selection: "home", odds: 2.1 })],
    fair4, { ...VB.DEFAULT_CFG, one_per_match: false }, n4).all.map((t) => `${t.market}|${t.src}|${(t.ev * 100).toFixed(1)}`).sort();
  // Pastrnak 0.4 × 2.6 = +4 % (pod 6 % Kalshi), Mayoral 0.3 × 3.45 = +3.5 % (pod 5 %); NHL vítěz 0.5 × 2.1 = +5 % (limit 1875)
  assert.deepStrictEqual(run([2.6, 3.45]), ["ml2|P|5.0"]);
  assert.deepStrictEqual(run([2.7, 3.55]), ["ml2|P|5.0", "scorer|K|8.0", "scorer|P|6.5"]);
  console.log("OK střelci Kalshi / nízký limit a NHL hlavní trhy");
}

// ---- Betano: výpis a detail zápasu (syrová data z betanoExtract) ----
{
  const s = (name, price, handicap = 0, fullName = null, col = 0) => [name, price, handicap, fullName, col];
  const st2 = (now + 3 * 3600) * 1000;
  const bList = { sport: "basketbal", kind: "list", events: [{ id: "1", name: "Indiana Pacers - Miami Heat", url: "/zapas-sance/x/1/", start: st2, lg: "USA - NBA",
    parts: ["Indiana Pacers", "Miami Heat"], mk: [
      { t: "H2HT", n: "Vítěz", s: [s("Indiana Pacers", 1.75, 0, "Indiana Pacers"), s("Miami Heat", 2.3, 0, "Miami Heat")] },
      { t: "FHOT", n: "Handicap", s: [s("Indiana Pacers -2.5", 1.93, -2.5, "Indiana Pacers"), s("Miami Heat +2.5", 1.87, 2.5, "Miami Heat")] },
      { t: "FTPO", n: "Celkový počet bodů", s: [s("Více než 235.5", 1.9, 235.5), s("Méně než 235.5", 1.91, 235.5)] }] }] };
  const bDet = { sport: "basketbal", kind: "event", events: [{ ...bList.events[0], mk: [
    { t: "PLNP", n: "Body", s: [], tl: { title: "Body", cols: [], rows: [{ title: "Pascal Siakam", s: [s("22+", 1.6), s("23+", 1.95), s("24+", 1.9)] }] } },
    { t: "FTPO", n: "Celkový počet bodů", s: [], tl: { title: "Celkový počet bodů", cols: ["Více než", "Méně než"], rows: [{ title: "228.5", s: [s("Více než 228.5", 1.45, 228.5), s("Méně než 228.5", 2.5, 228.5)] }] } },
    { t: "FT1H", n: "První čtvrtina - Handicap", s: [s("Indiana Pacers -1.5", 2.1, -1.5), s("Miami Heat +1.5", 1.75, 1.5)] }] }] };
  const bo = [...VB.parseBetano(bList.events[0], "basketbal"), ...VB.parseBetano(bDet.events[0], "basketbal")];
  const bk = bo.map((o) => (o.market === "detail" ? `${o.fkeys[0]}#${o.selection}@${o.odds}` : `${o.market}:${o.player}:${o.line}:${o.selection}@${o.odds}`)).sort();
  assert.deepStrictEqual(bk, ["ml2|#away@2.3", "ml2|#home@1.75", "player_points:Pascal Siakam:21.5:over@1.6", "player_points:Pascal Siakam:22.5:over@1.95",
    "player_points:Pascal Siakam:23.5:over@1.9", "spread@3|-1.5#away@1.75", "spread@3|-1.5#home@2.1", "spread|-2.5#away@1.87", "spread|-2.5#home@1.93",
    "total|228.5#over@1.45", "total|228.5#under@2.5", "total|235.5#over@1.9", "total|235.5#under@1.91"], JSON.stringify(bk));
  assert.ok(bo.every((o) => o.book === "Betano" && o.url.startsWith("https://www.betano.cz/") && o.match_id === "betano:1"));

  // fotbal: 1X2 jmény 1/0/2, dvojitá šance ve výpisu (10/02/12) i v detailu (A nebo Remíza), bez remízy, střelci jen sloupec Ano
  const fe = { id: "2", name: "Viking FK - Feyenoord Rotterdam", url: "/zapas-sance/y/2/", start: st2, lg: "Liga mistrů", parts: ["Viking FK", "Feyenoord Rotterdam"], mk: [
    { t: "MRES", n: "Výsledek zápasu", s: [s("1", 2.3, 0, "Viking FK"), s("0", 3.9, 0, "Remíza"), s("2", 2.7, 0, "Feyenoord Rotterdam")] },
    { t: "DBLC", n: "Dvojitá šance", s: [s("10", 1.47), s("02", 1.62), s("12", 1.25)] },
    { t: "DBLC", n: "Dvojitá šance", s: [s("Viking FK nebo Remíza", 1.48), s("Feyenoord Rotterdam nebo Remíza", 1.6), s("Viking FK nebo Feyenoord Rotterdam", 1.24)] },
    { t: "DNOB", n: "Sázka bez remízy", s: [s("Viking FK", 1.75), s("Feyenoord Rotterdam", 2.02)] },
    { t: "CSFT", n: "Přesný výsledek", s: [s("2 - 1", 10.25)] },
    { t: "PSCR", n: "Vstřelí gól", s: [], tl: { title: "Střelec gólu", cols: ["Ano", "První", "Poslední"], rows: [{ title: "Nacho Ferri", s: [s("Nacho Ferri (Viking FK)", 2.15, 0, null, 0), s("Nacho Ferri (Viking FK)", 5.7, 0, null, 1)] }] } }] };
  const fo = VB.parseBetano(fe, "fotbal");
  const fk3 = fo.map((o) => (o.market === "detail" ? `${o.fkeys.join("/")}#${o.selection}@${o.odds}` : `${o.market}:${o.player}:${o.selection}@${o.odds}`)).sort();
  assert.deepStrictEqual(fk3, ["cs|#2:1@10.25", "dc|#12@1.25", "dc|#1x@1.48", "dc|#x2@1.62", "ml2|/dnb|#away@2.02", "ml2|/dnb|#home@1.75",
    "ml3|#away@2.7", "ml3|#draw@3.9", "ml3|#home@2.3", "scorer:Nacho Ferri:yes@2.15"], JSON.stringify(fk3));

  // hokej: výsledek v základní době (@6), vítěz vč. prodloužení, 1. třetina z názvu; handicap AHOT se nebere
  const he = { id: "3", name: "Carolina Hurricanes - New York Rangers", url: "/z/3/", start: st2, lg: "USA - NHL", parts: ["Carolina Hurricanes", "New York Rangers"], mk: [
    { t: "MRES", n: "Výsledek (zákl. hrací doba)", s: [s("1", 1.52), s("0", 4.4), s("2", 4.9)] },
    { t: "H2HT", n: "Vítěz", s: [s("Carolina Hurricanes", 1.3), s("New York Rangers", 3.25)] },
    { t: "DBLC", n: "Dvojitá šance (zákl. hrací doba)", s: [s("Carolina Hurricanes/Remíza", 1.16), s("New York Rangers/Remíza", 2.22)] },
    { t: "AHOT", n: "Handicap", s: [s("Carolina Hurricanes -1.5", 2.4, -1.5)] },
    { t: "A3088", n: "Třetina 1 - Výsledek", s: [s("Carolina Hurricanes", 2.05), s("Remíza", 2.75)] },
    { t: "HCTG", n: "Počet gólů (zákl. hrací doba)", s: [s("Více než 5.5", 1.9, 5.5)] }] };
  const hk2 = VB.parseBetano(he, "hokej").map((o) => `${o.fkeys[0]}#${o.selection}`).sort();
  assert.deepStrictEqual(hk2, ["dc@6|#1x", "dc@6|#x2", "ml2|#away", "ml2|#home", "ml3@1|#draw", "ml3@1|#home", "ml3@6|#away", "ml3@6|#draw", "ml3@6|#home", "total@6|5.5#over"], JSON.stringify(hk2));

  // tenis: sety (2-0, vyhraje set, oba vyhrají set), vítěz setu z řádku tabulky; u hry na 3 vítězné sety se sety neberou
  const te = { id: "4", name: "Federico Arnaboldi - Kenta Miyoshi", url: "/z/4/", start: st2, lg: "Challenger - Kodaň", parts: ["Federico Arnaboldi", "Kenta Miyoshi"], mk: [
    { t: "HTOH", n: "Vítěz", s: [s("Federico Arnaboldi", 3.7), s("Kenta Miyoshi", 1.23)] },
    { t: "STWN", n: "Vítěz setu (Set 1)", s: [], tl: { title: "Vítěz setu", cols: [], rows: [{ title: "1", s: [s("Federico Arnaboldi", 2.95), s("Kenta Miyoshi", 1.3)] }] } },
    { t: "BTOF", n: "Přesný výsledek", s: [s("0 - 2", 1.67), s("2 - 1", 6.7)] },
    { t: "P1WS", n: "Federico Arnaboldi Vyhraje set", s: [s("Ano", 2.07), s("Ne", 1.67)] },
    { t: "P2WS", n: "Kenta Miyoshi Vyhraje set", s: [s("Ano", 1.08)] },
    { t: "BPWS", n: "Oba hráči vyhrají set", s: [s("Ano", 2.55)] }] };
  const tk2 = VB.parseBetano(te, "tenis").map((o) => `${o.fkeys[0]}#${o.selection}@${o.odds}`).sort();
  assert.deepStrictEqual(tk2, ["ml2@1|#away@1.3", "ml2@1|#home@2.95", "ml2|#away@1.23", "ml2|#home@3.7", "spread|-1.5#away@1.08",
    "spread|1.5#away@1.67", "spread|1.5#home@2.07", "total|2.5#over@2.55"], JSON.stringify(tk2));
  const te5 = { ...te, mk: [...te.mk, { t: "BTOF", n: "Přesný výsledek", s: [s("3 - 0", 3)] }] };
  assert.ok(!VB.parseBetano(te5, "tenis").some((o) => /spread|total/.test(o.fkeys[0])));

  // end-to-end: value na Betanu + výběr detailu + pozastavený Tipsport
  const bfair = { generated: Math.floor(Date.now() / 1000), games: [{ s: "basketbal", h: "Indiana Pacers", a: "Miami Heat", t: st2 / 1000, lg: "NBA", m: {
    "ml2|": { home: [0.55, "b1"], away: [0.45, "b2"], _l: 5000 }, "spread|-2.5": { home: [0.5, "b3"], away: [0.5, "b4"], _l: 3000 },
    "total|235.5": { over: [0.5, "b5"], under: [0.5, "b6"], _l: 3000 }, "total|236": { over: [0.49, "b7"], under: [0.51, "b8"], _l: 3000 } },
    p: [{ k: "player_points", pl: "Pascal Siakam", l: 22.5, lim: 1000, o: { over: [0.56, "pp1"], under: [0.44, "pp2"] } }] }] };
  const bcfg = { ...VB.DEFAULT_CFG };
  const tg = VB.betanoTargets(bfair, bcfg, [bList], now);
  assert.deepStrictEqual(tg.map((t) => t.url), ["https://www.betano.cz/zapas-sance/x/1/"]);
  assert.strictEqual(VB.betanoTargets(bfair, bcfg, [bList, bDet], now).length, 0); // detail už načtený
  // čas: zápas za 3 h od "now" testu; betanoScan bere skutečný čas -> posun začátku do budoucnosti
  const shift = (p) => ({ ...p, events: p.events.map((e) => ({ ...e, start: Date.now() + 3 * 3600e3 })) });
  bfair.games[0].t = Date.now() / 1000 + 3 * 3600;
  const br = VB.betanoScan(bfair, bcfg, [shift(bList), shift(bDet)]);
  const bt2 = br.tips.map((t) => `${t.book}:${t.market}:${t.player || ""}:${t.selection}@${t.odds}`).sort();
  // Miami 2.3 × 0.45 = +3.5 %; Siakam více než 22.5 @1.95 × 0.56 = +9.2 %
  assert.deepStrictEqual(bt2, ["Betano:detail::away@2.3", "Betano:player_points:Pascal Siakam:over@1.95"], JSON.stringify(bt2));
  const ts = VB.scan({ generated: Date.now() / 1000, games: [] }, { ...VB.DEFAULT_CFG });
  ts.then((r) => { assert.ok(/pozastaven/.test(r.log[0]) && r.tips.length === 0); console.log("OK Betano parser, detail, sken; Tipsport pozastaven"); });
}

// párování: shoda jen v obecných slovech (Town, City) není stejný zápas; rezervy a U19 se párují dál
{
  const c3 = { match_time_tolerance_min: 20, match_min_score: 0.62, match_min_margin: 0.08, aliases: {} };
  const g = (h, a) => ({ h, a, t: 1000, lg: "", m: {}, p: [] });
  assert.strictEqual(VB.matchEvent({ home: "Malvern Town", away: "Bath City", start_ts: 1000, sport: "fotbal" }, [g("Bedford Town", "Oxford City")], c3), null);
  assert.ok(VB.matchEvent({ home: "Cordoba CF B", away: "Real Betis Balompie C", start_ts: 1000, sport: "fotbal" }, [g("Cordoba II", "Real Betis III")], c3));
  assert.ok(VB.matchEvent({ home: "Manchester United U19", away: "RB Leipzig U19", start_ts: 1000, sport: "fotbal" }, [g("Manchester United", "RB Leipzig")], c3));
  assert.ok(VB.matchEvent({ home: "Hradec Králové", away: "HC Litvínov", start_ts: 1000, sport: "hokej" }, [g("Mountfield HK", "HC Litvinov")], c3));
  console.log("OK obecná slova v názvech");
}

// Betano: doskoky a asistence hráčů (milníky N+) + párování s Pinnacle na přesné linii
{
  const s = (name, price) => [name, price, 0, null, 0];
  const st3 = Date.now() + 3 * 3600e3;
  const ev = { id: "9", name: "Indiana Pacers - Miami Heat", url: "/z/9/", start: st3, lg: "USA - NBA", parts: ["Indiana Pacers", "Miami Heat"], mk: [
    { t: "PLTR", n: "Doskoky", s: [], tl: { title: "Doskoky", cols: [], rows: [{ title: "Bam Adebayo", s: [s("9+", 1.5), s("10+", 2.05)] }] } },
    { t: "PALA", n: "Asistence", s: [], tl: { title: "Asistence", cols: [], rows: [{ title: "Tyrese Haliburton", s: [s("9+", 1.8)] }] } }] };
  const o = VB.parseBetano(ev, "basketbal").map((x) => `${x.market}:${x.player}:${x.line}@${x.odds}`).sort();
  assert.deepStrictEqual(o, ["player_assists:Tyrese Haliburton:8.5@1.8", "player_rebounds:Bam Adebayo:8.5@1.5", "player_rebounds:Bam Adebayo:9.5@2.05"], JSON.stringify(o));
  const f = { generated: Date.now() / 1000, games: [{ s: "basketbal", h: "Indiana Pacers", a: "Miami Heat", t: st3 / 1000, lg: "NBA", m: { "ml2|": { home: [0.5, "x"], away: [0.5, "y"], _l: 3000 } }, p: [
    { k: "player_rebounds", pl: "Bam Adebayo", l: 9.5, lim: 500, o: { over: [0.55, "r1"], under: [0.45, "r2"] } }] }] };
  const r = VB.betanoScan(f, { ...VB.DEFAULT_CFG }, [{ sport: "basketbal", kind: "event", events: [ev] }]);
  assert.deepStrictEqual(r.tips.map((t) => `${t.market}:${t.line}:${t.label}`), ["player_rebounds:9.5:Doskoky hráče Bam Adebayo: více než 9.5"]);
  console.log("OK Betano doskoky a asistence");
}
