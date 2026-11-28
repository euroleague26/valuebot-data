import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from fair import model


class Model(unittest.TestCase):
    def test_matrix_matches_inputs(self):
        ph, pd, pa = 0.50, 0.27, 0.23
        mx = model.score_matrix(ph, pd, pa, 2.5, 0.52)
        N = range(model.MAXG + 1)
        self.assertAlmostEqual(sum(mx[i][j] for i in N for j in N if i > j), ph, places=6)
        self.assertAlmostEqual(sum(mx[i][i] for i in N), pd, places=6)
        self.assertAlmostEqual(sum(map(sum, mx)), 1.0, places=6)
        over = sum(mx[i][j] for i in N for j in N if i + j > 2.5)
        self.assertAlmostEqual(over, 0.52, delta=0.03)  # po kalibraci remíz jen přibližně

    def test_derive(self):
        g = {"m": {"ml3|": {"home": [0.5, "m:1:ml3:None:home"], "draw": [0.27, "a"], "away": [0.23, "b"], "_l": 2000.0},
                   "total|2.5": {"over": [0.52, "c"], "under": [0.48, "d"], "_l": 2000.0}}}
        out = model.derive(g)
        self.assertAlmostEqual(out["dc|"]["1x"][0], 0.77, places=4)
        for k in ("btts|", "mbt|2.5", "cs|", "tg|", "fg|"):
            self.assertIn(k, out)
            tot = sum(v[0] for s, v in out[k].items() if not s.startswith("_"))
            if k in ("cs|", "tg|"):  # useknuté na 6:6 / 9 gólů
                self.assertTrue(0.99 < tot <= 1.0001, (k, tot))
            else:
                self.assertAlmostEqual(tot, 1.0, places=3)
        self.assertEqual(out["btts|"]["_src"], "M")
        self.assertTrue(out["btts|"]["yes"][1].startswith("x:m:1:ml3:None:btts|"))
        self.assertTrue(0.4 < out["btts|"]["yes"][0] < 0.65)
        # 1:1 pravděpodobnější než 4:4
        self.assertGreater(out["cs|"]["1:1"][0], out["cs|"]["4:4"][0])


if __name__ == "__main__":
    unittest.main()
