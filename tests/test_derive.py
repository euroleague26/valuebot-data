import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from fair import derive, dmath


def e(**sels):
    return {**{s: [p, f"m:42:k:{s}"] for s, p in sels.items()}, "_l": 1000.0}


class Hockey(unittest.TestCase):
    g = {"s": "hokej", "m": {"ml3@6|": e(home=0.47, draw=0.22, away=0.31), "total@6|5.5": e(over=0.48, under=0.52),
                             "ml2|": e(home=0.58, away=0.42), "total@1|1.5": e(over=0.55, under=0.45)}}

    def test_calibration(self):
        d = derive.params(self.g)
        self.assertEqual(d["id"], "42")
        self.assertEqual(set(d) - {"id"}, {"@6", "", "@1", "@2", "@3"})
        reg = d["@6"]
        self.assertAlmostEqual(dmath.prob(reg, "ml3", None, "home"), 0.47, places=3)
        self.assertAlmostEqual(dmath.prob(reg, "ml3", None, "draw"), 0.22, places=3)
        self.assertAlmostEqual(dmath.prob(reg, "total", 5.5, "over"), 0.48, places=2)
        self.assertAlmostEqual(dmath.prob(d[""], "ml2", None, "home"), 0.58, places=2)
        self.assertAlmostEqual(dmath.prob(d["@1"], "total", 1.5, "over"), 0.55, places=2)
        # vč. prodloužení je víc gólů než v základní době; −1.5 vč. prodloužení = výhra o 2+ v základní době
        self.assertGreater(dmath.prob(d[""], "total", 5.5, "over"), 0.48)
        self.assertAlmostEqual(dmath.prob(d[""], "spread", -1.5, "home"), dmath.prob(reg, "spread", -1.5, "home"), places=6)
        # třetiny: 3. třetina gólovější než 1.
        self.assertGreater(dmath.prob(d["@3"], "total", 1.5, "over"), dmath.prob(d["@1"], "total", 1.5, "over"))

    def test_probabilities_sum(self):
        d = derive.params(self.g)
        for tag in ("@6", "", "@2"):
            for mk, L, a, b in (("total", 5, "over", "under"), ("tth", 2.5, "over", "under"), ("spread", -1, "home", "away")):
                self.assertAlmostEqual(dmath.prob(d[tag], mk, L, a) + dmath.prob(d[tag], mk, L, b), 1.0, places=9)
        self.assertIsNone(dmath.prob(d["@6"], "total", 5.25, "over"))  # čtvrtinová linie
        self.assertIsNone(dmath.prob(d[""], "ml3", None, "home"))       # vč. prodloužení není remíza

    def test_ref(self):
        d = derive.params(self.g)
        closing = {f"dp:{d['id']}@2": [d["@2"], 1]}
        p = dmath.prob_ref(closing, f"n:dp:{d['id']}@2:tth:0.5:over")
        self.assertAlmostEqual(p, dmath.prob(d["@2"], "tth", 0.5, "over"), places=12)
        self.assertIsNone(dmath.prob_ref(closing, "n:dp:1@9:tth:0.5:over"))

    def test_player_points_ref(self):
        # Dillon Brooks 29. 11. 2026: Pinnacle 15.5 over 49.1 % -> pod 17.5 (shodné se scan.js ppProb)
        closing = {"p:1641405970:1641405971": [0.49104, 1]}
        p = dmath.prob_ref(closing, "n:pp:1641405970:1641405971:15.5:17.5:under")
        self.assertAlmostEqual(p, 0.6350285, places=5)
        self.assertAlmostEqual(dmath.pp_prob(15.5, 0.49104, 15.5, "over"), 0.49104, places=6)
        self.assertIsNone(dmath.prob_ref(closing, "n:pp:1:2:15.5:17.5:under"))


class Basket(unittest.TestCase):
    def test_normal(self):
        m = {"total|160.5": e(over=0.5, under=0.5), "total|165.5": e(over=0.39, under=0.61),
             "spread|-4.5": e(home=0.5, away=0.5), "ml2|": e(home=0.64, away=0.36),
             "total@1|80.5": e(over=0.5, under=0.5), "spread@1|-2.5": e(home=0.5, away=0.5)}
        d = derive.params({"s": "basketbal", "m": m})
        self.assertAlmostEqual(d[""]["T"][0], 160.5, delta=0.3)
        self.assertAlmostEqual(d[""]["M"][0], 4.5, delta=0.3)
        self.assertAlmostEqual(dmath.prob(d[""], "total", 165.5, "over"), 0.39, delta=0.02)
        # týmové body: domácí ≈ (160.5 + 4.5) / 2
        self.assertAlmostEqual(d[""]["H"][0], 82.5, delta=0.5)
        self.assertAlmostEqual(dmath.prob(d[""], "tth", 82.5, "over"), 0.5, delta=0.02)
        self.assertAlmostEqual(d["@3"]["T"][0], 40.25, delta=0.2)
        self.assertIn("@5", d)


class Football(unittest.TestCase):
    def test_team_totals(self):
        m = {"ml3|": e(home=0.5, draw=0.27, away=0.23), "total|2.5": e(over=0.52, under=0.48),
             "total|2.25": e(over=0.56, under=0.44)}  # čtvrtinová linie se ke kalibraci nepoužije
        d = derive.params({"s": "fotbal", "m": m})
        self.assertGreater(dmath.prob(d[""], "tth", 0.5, "over"), dmath.prob(d[""], "tta", 0.5, "over"))
        self.assertAlmostEqual(dmath.prob(d[""], "ml3", None, "draw"), 0.27, places=4)


if __name__ == "__main__":
    unittest.main()
