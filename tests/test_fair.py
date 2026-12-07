import json, os, sys, tempfile, time, unittest
from datetime import datetime, timezone
from unittest import mock
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import build_fair
from fair import pinnacle, kambi, extra

START = time.time() + 3 * 3600
UTC = datetime.fromtimestamp(START, timezone.utc).isoformat().replace("+00:00", "Z")


def am(d):
    return round((d - 1) * 100) if d >= 2 else round(-100 / (d - 1))


def game(i, h, a):
    return {"id": i, "type": "matchup", "parentId": None, "startTime": UTC, "league": {"name": "L"},
            "participants": [{"alignment": "home", "name": h}, {"alignment": "away", "name": a}]}


DATA = {
    4: ([game(100, "Czech Republic", "Belgium")],
        [{"matchupId": 100, "type": "moneyline", "period": 0, "limits": [{"amount": 3000, "type": "maxRiskStake"}],
          "prices": [{"designation": "home", "price": am(1.62)}, {"designation": "away", "price": am(2.38)}]},
         {"matchupId": 100, "type": "total", "period": 0,
          "prices": [{"designation": "over", "price": am(1.95), "points": 160.5},
                     {"designation": "under", "price": am(1.89), "points": 160.5}]}]),
    19: ([game(200, "Vegas Golden Knights", "Montreal Canadiens"),
          {"id": 201, "type": "special", "parentId": 200, "special": {"description": "Jack Eichel (Goals)"},
           "participants": [{"id": 1, "name": "Over"}, {"id": 2, "name": "Under"}]}],
         [{"matchupId": 201, "type": "total", "period": 0,
           "prices": [{"participantId": 1, "price": am(2.2), "points": 0.5}, {"participantId": 2, "price": am(1.67), "points": 0.5}]}]),
    7: ([{"id": 300, "type": "special", "parentId": None, "startTime": UTC,
          "special": {"description": "Qatar Grand Prix - Winner"},
          "participants": [{"id": 10 + i, "name": n} for i, n in enumerate(["Lando Norris", "Max Verstappen", "Oscar Piastri", "George Russell"])]}],
        [{"matchupId": 300, "type": "moneyline", "period": 0,
          "prices": [{"participantId": 10 + i, "price": am(o)} for i, o in enumerate([2.2, 2.8, 4.5, 9.0])]}]),
}


class Build(unittest.TestCase):
    def test_build(self):
        sports = [{"id": 4, "name": "Basketball"}, {"id": 19, "name": "Hockey"}, {"id": 7, "name": "Formula 1"}]
        with mock.patch.object(pinnacle.PinnacleGuest, "sports", lambda self: sports), \
             mock.patch.object(pinnacle.PinnacleGuest, "sport_data", lambda self, sid: DATA[sid]), \
             mock.patch.object(kambi, "fetch", side_effect=Exception("x")), \
             mock.patch.object(extra, "smarkets_games", return_value=[]), \
             mock.patch.object(extra, "kalshi_events", return_value=[]), \
             mock.patch.object(extra, "kalshi_player_points", return_value=[]), \
             mock.patch.object(extra, "kalshi_nhl_props", return_value=[]):
            d = tempfile.mkdtemp()
            build_fair.main(d)
            fair = json.load(open(os.path.join(d, "fair.json")))
            closing = json.load(open(os.path.join(d, "closing.json")))
        bb = next(g for g in fair["games"] if g["s"] == "basketbal")
        self.assertEqual(set(bb["m"]), {"ml2|", "total|160.5"})
        self.assertEqual(bb["m"]["ml2|"]["_l"], 3000.0)
        self.assertIsNone(bb["m"]["total|160.5"]["_l"])
        hk = next(g for g in fair["games"] if g["s"] == "hokej")
        self.assertEqual(hk["p"][0]["k"], "scorer")
        self.assertEqual(set(hk["p"][0]["o"]), {"yes", "no"})
        self.assertEqual(len(fair["outrights"]), 1)
        self.assertEqual(fair["outrights"][0]["s"], "f1")
        self.assertAlmostEqual(sum(v[0] for v in fair["outrights"][0]["r"].values()), 1.0, places=3)
        ref = bb["m"]["ml2|"]["away"][1]
        self.assertIn(ref, closing)
        self.assertEqual(len(closing[ref]), 3)  # [p, začátek, čas záznamu]
        self.assertLessEqual(closing[ref][2], closing[ref][1])


if __name__ == "__main__":
    unittest.main()


class Specials(unittest.TestCase):
    def test_nhl_player_props(self):
        from fair.pinnacle import classify_special as c
        ou = ["Over", "Under"]
        self.assertEqual(c("Auston Matthews Total Points", ou), ("player_points", "Auston Matthews"))
        self.assertEqual(c("Connor McDavid Total Assists", ou), ("player_assists", "Connor McDavid"))
        self.assertEqual(c("Matt Coronato Total Goals", ou), ("scorer_ou", "Matt Coronato"))
        self.assertIsNone(c("Colorado Avalanche Goals", ou))
        self.assertIsNone(c("Sergei Bobrovsky Total Saves", ou))


def test_classify_rebounds():
    from fair.pinnacle import classify_special
    assert classify_special("Bam Adebayo (Rebounds)", ["Over", "Under"]) == ("player_rebounds", "Bam Adebayo")
    assert classify_special("Bam Adebayo Total Rebounds", ["Over", "Under"]) == ("player_rebounds", "Bam Adebayo")
