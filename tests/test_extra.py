import os, sys, time, unittest
from datetime import datetime, timezone
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from fair import extra

NOW = time.time()
START = NOW + 5 * 3600
ISO = datetime.fromtimestamp(START, timezone.utc).isoformat().replace("+00:00", "Z")


class FakeClient:
    def __init__(self, routes):
        self.routes = routes

    def get_json(self, url):
        for k, v in self.routes.items():
            if k in url:
                return v
        raise RuntimeError("404 " + url)


class Smarkets(unittest.TestCase):
    def test_parse(self):
        routes = {
            "events/?type=football_match": {"events": [{"id": "1", "name": "Arsenal vs Chelsea", "start_datetime": ISO, "full_slug": "/sport/football/england-premier-league/x"}]},
            "events/?type=": {"events": []},
            "events/1/markets/": {"markets": [
                {"id": "10", "event_id": "1", "state": "open", "market_type": {"name": "WINNER_3_WAY"}},
                {"id": "11", "event_id": "1", "state": "open", "market_type": {"name": "OVER_UNDER", "param": "2.5"}},
                {"id": "12", "event_id": "1", "state": "open", "market_type": {"name": "CORRECT_SCORE"}}]},
            "markets/10,11/contracts/": {"contracts": [
                {"id": "a", "market_id": "10", "contract_type": {"name": "HOME"}},
                {"id": "b", "market_id": "10", "contract_type": {"name": "DRAW"}},
                {"id": "c", "market_id": "10", "contract_type": {"name": "AWAY"}},
                {"id": "d", "market_id": "11", "contract_type": {"name": "OVER"}},
                {"id": "e", "market_id": "11", "contract_type": {"name": "UNDER"}}]},
            "markets/10,11/quotes/": {
                "a": {"bids": [{"price": 4900}], "offers": [{"price": 5100}]},
                "b": {"bids": [{"price": 2600}], "offers": [{"price": 2800}]},
                "c": {"bids": [{"price": 2300}], "offers": [{"price": 2500}]},
                "d": {"bids": [{"price": 5000}], "offers": [{"price": 5600}]},   # rozpětí 6 % -> vyřadit
                "e": {"bids": [{"price": 4400}], "offers": [{"price": 5000}]}},
        }
        gs = extra.smarkets_games(NOW, client=FakeClient(routes))
        self.assertEqual(len(gs), 1)
        g = gs[0]
        self.assertEqual((g["h"], g["a"]), ("Arsenal", "Chelsea"))
        self.assertEqual(set(g["m"]), {("ml3", None)})  # O/U vyřazen kvůli rozpětí
        self.assertAlmostEqual(sum(g["m"][("ml3", None)]["probs"].values()), 1.0)


class Merge(unittest.TestCase):
    def test_merge_weights_and_add(self):
        games = [{"s": "fotbal", "h": "Arsenal", "a": "Chelsea", "t": START, "lg": "EPL", "p": [],
                  "m": {"ml3|": {"home": [0.50, "r1"], "draw": [0.27, "r2"], "away": [0.23, "r3"], "_l": 5000.0}}},
                 {"s": "hokej", "h": "Seattle Kraken", "a": "Anaheim Ducks", "t": START, "lg": "NHL", "p": [],
                  "m": {"ml2|": {"home": [0.40, "h1"], "away": [0.60, "h2"], "_l": 500.0}}}]
        sm = [{"s": "fotbal", "h": "Arsenal", "a": "Chelsea", "t": START + 60, "lg": "Smarkets",
               "m": {("ml3", None): {"probs": {"home": 0.53, "draw": 0.26, "away": 0.21}, "refs": {}}}},
              {"s": "fotbal", "h": "Sparta Prague", "a": "Slavia Prague", "t": START, "lg": "Smarkets cze",
               "m": {("ml3", None): {"probs": {"home": 0.4, "draw": 0.3, "away": 0.3}, "refs": {"home": "s:1", "draw": "s:2", "away": "s:3"}}}}]
        day = datetime.fromtimestamp(START, timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
        ka = [{"sport": "hokej", "day_ts": day, "event": "KXNHLGAME-X",
               "outcomes": {"Anaheim": (0.63, "k:1"), "Seattle": (0.37, "k:2")}}]
        log = []
        out = extra.merge(games, sm, ka, log)
        ars = out[0]["m"]["ml3|"]
        # Pinnacle váha 3 (limit 5000), Smarkets 2
        self.assertAlmostEqual(ars["home"][0], (3 * 0.50 + 2 * 0.53) / 5, places=5)
        self.assertEqual(ars["_src"], "P+S")
        self.assertEqual(ars["home"][1], "r1")  # ref zůstává z Pinnacle
        sea = out[1]["m"]["ml2|"]
        self.assertAlmostEqual(sea["home"][0], (2 * 0.40 + 1 * 0.37) / 3, places=5)
        self.assertEqual(sea["_src"], "P+K")
        self.assertEqual(len(out), 3)  # Sparta-Slavia doplněno jen ze Smarkets
        self.assertEqual(out[2]["m"]["ml3|"]["_src"], "S")
        self.assertIsNone(out[2]["m"]["ml3|"]["_l"])

    def test_kalshi_wrong_league_and_outlier(self):
        # 29. 11. 2026: NBA Sacramento Kings - Minnesota (Pinnacle 22.3 %, limit 3000) dostal i univerzitní Kalshi
        nba = {"s": "basketbal", "h": "Sacramento Kings", "a": "Minnesota Timberwolves", "t": START, "lg": "NBA", "p": [],
               "m": {"ml2|": {"home": [0.2233, "p1"], "away": [0.7767, "p2"], "_l": 3000.0}}}
        day = datetime.fromtimestamp(START, timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
        ka = [{"sport": "basketbal", "series": "KXNCAAMBGAME", "day_ts": day, "event": "KXNCAAMBGAME-X",
               "outcomes": {"Sacramento": (0.36, "k:1"), "Minnesota": (0.64, "k:2")}},
              {"sport": "basketbal", "series": "KXNBAGAME", "day_ts": day, "event": "KXNBAGAME-Y",
               "outcomes": {"Sacramento": (0.24, "k:3"), "Minnesota": (0.76, "k:4")}},
              {"sport": "basketbal", "series": "KXNBAGAME", "day_ts": day, "event": "KXNBAGAME-Z",
               "outcomes": {"Sacramento Kings": (0.235, "k:5"), "Minnesota Timberwolves": (0.765, "k:6")}}]
        log = []
        out = extra.merge([nba], [], ka, log)
        e = out[0]["m"]["ml2|"]
        self.assertEqual(e["_src"], "P+K")  # NCAA pryč, z NBA jen jeden (nejlepší shoda jmen)
        self.assertAlmostEqual(e["home"][0], (3 * 0.2233 + 0.235) / 4, places=5)
        # vedlejší zdroj daleko od Pinnacle s dobrým limitem se zahodí
        nba2 = {**nba, "m": {"ml2|": {"home": [0.2233, "p1"], "away": [0.7767, "p2"], "_l": 3000.0}}}
        ka2 = [{"sport": "basketbal", "series": "KXNBAGAME", "day_ts": day, "event": "KXNBAGAME-Y",
                "outcomes": {"Sacramento": (0.30, "k:3"), "Minnesota": (0.70, "k:4")}}]
        out = extra.merge([nba2], [], ka2, log)
        self.assertEqual(out[0]["m"]["ml2|"]["_src"], "P")
        self.assertAlmostEqual(out[0]["m"]["ml2|"]["home"][0], 0.2233, places=5)
        self.assertIn("zahozeno pro odchylku od Pinnacle 1", log[-1])

    def test_kalshi_player_points(self):
        mk = lambda t, sub, bid, ask, ev="KXNBAPTSPROT-26NOV30SACMIN": {"ticker": t, "event_ticker": ev, "yes_sub_title": sub,
                                                                        "yes_bid_dollars": str(bid), "yes_ask_dollars": str(ask)}
        got = extra.parse_kalshi_pp([mk("T1", "Keegan Murray: 15+", 0.55, 0.58), mk("T2", "Zach LaVine: 20+", 0.30, 0.40),
                                     mk("T3", "Bones Hyland: 15+", 0.47, 0.50), mk("T4", "Nobody: 10+", 0.5, 0.52, "KXNBAPTS-26NOV30XXXYYY")],
                                    "KXNBAPTSPROT")
        self.assertEqual([(p["player"], p["line"]) for p in got], [("Keegan Murray", 14.5), ("Bones Hyland", 14.5)])  # LaVine: široké rozpětí
        self.assertEqual(got[0]["teams"], ("Sacramento Kings", "Minnesota Timberwolves"))
        start = got[0]["day_ts"] + 26 * 3600
        g = {"s": "basketbal", "h": "Sacramento Kings", "a": "Minnesota Timberwolves", "t": start, "lg": "NBA", "m": {},
             "p": [{"k": "player_points", "pl": "Bones Hyland", "l": 14.5, "lim": 250, "o": {"over": [0.481, "p:1"], "under": [0.519, "p:2"]}}]}
        log = []
        extra.merge_player_points([g], got, log)
        ks = [p for p in g["p"] if p.get("src") == "K"]
        self.assertEqual([(p["pl"], p["l"]) for p in ks], [("Keegan Murray", 14.5)])  # Hyland má Pinnacle -> jen porovnání
        self.assertAlmostEqual(ks[0]["o"]["over"][0], 0.565, places=4)
        self.assertEqual(ks[0]["o"]["over"][1], "k:T1:yes")
        self.assertIn("přidáno 1, shodná linie s Pinnacle 1", log[-1])

    def test_kalshi_date(self):
        self.assertEqual(datetime.fromtimestamp(extra._ka_date("KXNHLGAME-26DEC04SEAANA"), timezone.utc).date().isoformat(), "2026-12-04")
        self.assertEqual(extra._ka_sport("KXNHLGAME"), "hokej")
        self.assertEqual(extra._ka_sport("KXEPLGAME"), "fotbal")


if __name__ == "__main__":
    unittest.main()
