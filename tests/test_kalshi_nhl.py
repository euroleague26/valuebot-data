import unittest

from fair import extra


def mk(sub, ev, bid, ask, t="T1"):
    return {"yes_sub_title": sub, "event_ticker": ev, "yes_bid_dollars": str(bid), "yes_ask_dollars": str(ask), "ticker": t}


class KalshiNhl(unittest.TestCase):
    def test_parse_and_merge(self):
        ev = "KXNHLPTS-26DEC01BOSFLA"
        pts = extra.parse_kalshi_nhl([mk("David Pastrnak: 1+", ev, 0.60, 0.63, "P1"), mk("David Pastrnak: 2+", ev, 0.25, 0.27, "P2"),
                                      mk("Brad Marchand: 1+", ev, 0.30, 0.40, "P3")], "KXNHLPTS", "player_points")
        self.assertEqual([(p["line"], round(p["p"], 3)) for p in pts], [(0.5, 0.615), (1.5, 0.26)])  # široké rozpětí pryč
        goals = extra.parse_kalshi_nhl([mk("David Pastrnak: 1+", "KXNHLGOAL-26DEC01BOSFLA", 0.40, 0.42, "G1"),
                                        mk("David Pastrnak: 2+", "KXNHLGOAL-26DEC01BOSFLA", 0.08, 0.10, "G2")], "KXNHLGOAL", "scorer")
        self.assertEqual([(g["line"], g["kind"]) for g in goals], [(None, "scorer")])
        day = pts[0]["day_ts"]
        games = [{"s": "hokej", "lg": "NHL", "h": "Florida Panthers", "a": "Boston Bruins", "t": day + 24 * 3600, "p": [
                     {"k": "scorer", "pl": "David Pastrnak", "l": None, "o": {}}]},
                 {"s": "hokej", "lg": "NHL", "h": "Utah Mammoth", "a": "Vegas Golden Knights", "t": day + 24 * 3600, "p": []}]
        log = []
        extra.merge_nhl_props(games, pts + goals, log)
        ks = [(p["k"], p["l"], p["o"].get("over", p["o"].get("yes"))[1]) for p in games[0]["p"] if p.get("src") == "K"]
        # body přidány (pořadí týmů obrácené), gól ne – Pinnacle střelce má
        self.assertEqual(ks, [("player_points", 0.5, "k:P1:yes"), ("player_points", 1.5, "k:P2:yes")])
        self.assertIn("přidáno 2", log[-1])


if __name__ == "__main__":
    unittest.main()
