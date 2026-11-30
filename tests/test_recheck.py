from fair import recheck


def row(mid, typ, prices, period=0, limit=1000, side=None):
    r = {"matchupId": mid, "type": typ, "period": period, "status": "open",
         "limits": [{"type": "maxRiskStake", "amount": limit}], "prices": prices}
    if side:
        r["side"] = side
    return r


def test_parse_ref():
    assert recheck.parse_ref("m:1641007758:ml3:None:away") == ("m", "1641007758", "m:1641007758:ml3:None:away")
    assert recheck.parse_ref("m:1641007742:ml3@6|:home")[0:2] == ("m", "1641007742")
    assert recheck.parse_ref("p:1641445160:1641445162")[0:2] == ("p", "1641445160")
    assert recheck.parse_ref("x:m:1640284065:ml3:None:dc|:1x")[0:2] == ("x", "1640284065")
    assert recheck.parse_ref("k:KXNHLPTS-26NOV30PHITOR-PHIDBARKEY86-1:no")[0:2] == ("k", "KXNHLPTS-26NOV30PHITOR-PHIDBARKEY86-1")
    assert recheck.parse_ref("n:dp:123:tth|3.5:over") is None


def test_pin_main_ml3_legacy_and_regular_time_refs():
    rows = [
        row(7, "moneyline", [{"designation": "home", "price": 100}, {"designation": "draw", "price": 250},
                             {"designation": "away", "price": 284}]),
        row(7, "moneyline", [{"designation": "home", "price": 200}, {"designation": "draw", "price": 300},
                             {"designation": "away", "price": 110}], period=6),
    ]
    t = recheck.pin_main(rows, "7")
    p_away, lim = t["m:7:ml3:None:away"]
    assert 0.23 < p_away < 0.27 and lim == 1000  # power devig ubírá víc outsiderovi
    assert abs(sum(t[f"m:7:ml3:None:{s}"][0] for s in ("home", "draw", "away")) - 1) < 1e-9
    assert "m:7:ml3@6|:home" in t
    # dvojitá šance dopočtená z 1X2
    assert abs(t["x:m:7:ml3:None:dc|:1x"][0] - (t["m:7:ml3:None:home"][0] + t["m:7:ml3:None:draw"][0])) < 1e-9


def test_pin_main_total_ref_format():
    rows = [row(9, "total", [{"designation": "over", "points": 218.5, "price": -105},
                             {"designation": "under", "points": 218.5, "price": -105}])]
    t = recheck.pin_main(rows, "9")
    assert abs(t["m:9:total:218.5:under"][0] - 0.5) < 1e-9


def test_pin_special_scorer():
    rows = [row(5, "moneyline", [{"participantId": 51, "price": 200}, {"participantId": 52, "price": -250}], limit=250)]
    t = recheck.pin_special(rows, "5")
    assert set(t) == {"p:5:51", "p:5:52"}
    assert abs(t["p:5:51"][0] + t["p:5:52"][0] - 1) < 1e-9 and t["p:5:51"][1] == 250


def test_kalshi_prob():
    m = {"yes_bid_dollars": "0.30", "yes_ask_dollars": "0.34", "status": "active"}
    assert abs(recheck.kalshi_prob(m, "yes") - 0.32) < 1e-9
    assert abs(recheck.kalshi_prob(m, "no") - 0.68) < 1e-9
    assert recheck.kalshi_prob({"yes_bid_dollars": "0.1", "yes_ask_dollars": "0.3"}, "yes") is None


def test_apply_drops_moved_market_and_keeps_good_one():
    tips = [
        {"name": "Wolves U21 - Middlesbrough U21", "market": "ml3", "selection": "away", "odds": 3.98, "ev": 19.3,
         "fair_odds": 3.337, "stake": 160, "ref": "m:1:ml3:None:away", "src": "P+S", "min_ev": 0.03},
        {"name": "Toronto - Philadelphia", "market": "scorer", "selection": "no", "odds": 1.33, "ev": 6.2,
         "fair_odds": 1.252, "stake": 200, "ref": "p:2:3", "src": "P", "min_ev": 0.03},
        {"name": "X", "market": "detail", "selection": "over", "odds": 2.0, "ev": 5, "fair_odds": 1.9,
         "stake": 50, "ref": "n:dp:1:tth|1.5:over", "src": "D", "min_ev": 0.04},
    ]
    live = {"refs": {"m:1:ml3:None:away": {"p": 0.252, "lim": 750}, "p:2:3": {"p": 0.80, "lim": 250}}}
    res = {r["ref"]: r for r in recheck.apply(tips, live)}
    assert res["m:1:ml3:None:away"]["status"] == "zmizel" and res["m:1:ml3:None:away"]["stake"] == 0
    assert res["p:2:3"]["status"] == "ok" and res["p:2:3"]["live"]["ev"] == 6.4 and res["p:2:3"]["stake"] > 0
    assert res["n:dp:1:tth|1.5:over"]["status"] == "neověřeno" and res["n:dp:1:tth|1.5:over"]["stake"] == 50
