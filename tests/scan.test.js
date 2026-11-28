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
