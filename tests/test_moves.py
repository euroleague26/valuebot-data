import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from fair import moves


def game(p_home, lim=2000, t=10_000):
    return [{"s": "hokej", "h": "Sparta", "a": "Slavia", "t": t, "lg": "ELH",
             "m": {"ml2|": {"home": [p_home, "r:h"], "away": [1 - p_home, "r:a"], "_l": lim}}}]


class Moves(unittest.TestCase):
    def test_detect(self):
        h = {}
        self.assertEqual(moves.update_and_detect(h, game(0.50), 0), [])
        self.assertEqual(moves.update_and_detect(h, game(0.51), 900), [])       # malý pohyb
        g = game(0.56)
        mv = moves.update_and_detect(h, g, 1800)                                 # +6 p.b., +12 %
        self.assertEqual(len(mv), 1)
        self.assertEqual(mv[0]["sel"], "home")
        self.assertAlmostEqual(mv[0]["p0"], 0.50)
        self.assertIn("_mv", g[0]["m"]["ml2|"])
        # stejný pohyb se znovu nehlásí
        self.assertEqual(moves.update_and_detect(h, game(0.565), 2700), [])
        # ale trh zůstane označený pro skener
        g2 = game(0.565)
        moves.update_and_detect(h, g2, 3600)
        self.assertEqual(g2[0]["m"]["ml2|"]["_mv"]["home"], 0.06)
        txt = moves.alert_text(mv, 1800)
        self.assertIn("Sparta – Slavia: vítěz: Sparta", txt)
        self.assertIn("2.00 → 1.79", txt)

    def test_low_limit_and_far_games_ignored(self):
        h = {}
        moves.update_and_detect(h, game(0.5, lim=100), 0)
        self.assertEqual(moves.update_and_detect(h, game(0.6, lim=100), 900), [])
        h = {}
        moves.update_and_detect(h, game(0.5, t=200_000), 0)
        self.assertEqual(moves.update_and_detect(h, game(0.6, t=200_000), 900), [])

    def test_old_history_pruned(self):
        h = {}
        moves.update_and_detect(h, game(0.5), 0)
        moves.update_and_detect(h, game(0.6, t=40_000), 20_000)   # starý záznam mimo okno -> žádný pohyb
        self.assertEqual(len(h["p"]["r:h"]), 1)

    def test_describe(self):
        m = {"s": "fotbal", "h": "A", "a": "B", "key": "spread|-1.5", "sel": "away", "p0": 0.4, "p": 0.45, "lim": 3000}
        self.assertIn("handicap B +1.5", moves.describe(m))
        m = {"s": "hokej", "h": "A", "a": "B", "key": "total@6|5.5", "sel": "over", "p0": 0.4, "p": 0.45, "lim": 800}
        self.assertIn("celkem více než 5.5 (základní doba)", moves.describe(m))


class Dedupe(unittest.TestCase):
    def test_alt_lines_and_cooldown(self):
        def g(shift):
            m = {f"total|{l}": {"over": [p + shift, f"r{l}o"], "under": [1 - p - shift, f"r{l}u"], "_l": 1000}
                 for l, p in ((150.5, 0.6), (155.5, 0.45), (160.5, 0.3))}
            return [{"s": "basketbal", "h": "A", "a": "B", "t": 10_000, "m": m}]
        h = {}
        moves.update_and_detect(h, g(0), 0)
        mv = moves.update_and_detect(h, g(0.08), 900)
        self.assertEqual(len(mv), 1)
        self.assertEqual(mv[0]["key"], "total|155.5")
        self.assertTrue(moves.should_alert(h, mv, 900))
        weak = [{**mv[0], "p0": 0.5, "p": 0.54}]
        self.assertFalse(moves.should_alert(h, weak, 1800))        # do 45 min jen silný pohyb
        self.assertTrue(moves.should_alert(h, [{**mv[0], "p0": 0.4, "p": 0.5}], 1800))
        self.assertTrue(moves.should_alert(h, weak, 900 + 46 * 60 + 900))


if __name__ == "__main__":
    unittest.main()
