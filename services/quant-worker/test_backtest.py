import unittest
from backtest import run


class Backtest(unittest.TestCase):
    def setUp(self):
        self.bars = [dict(time=i*60000, open=p, high=max(p,c), low=min(p,c), close=c, volume=100)
                     for i,(p,c) in enumerate([(50,60),(100,120),(90,80),(80,90)])]
        self.signals = [{"signal": s} for s in ("Buy","Sell","Hold","Buy")]

    def test_next_open(self):
        result = run(self.bars, self.signals, 1, 0, 0)
        self.assertEqual([t["price"] for t in result["trades"]], [100,90])
        self.assertEqual([x["equity"] for x in result["curve"]], [100000,120000,90000,90000])
        self.assertEqual(result["metrics"]["Net P&L USD"], -10000)
        self.assertEqual(result["metrics"]["Max drawdown %"], 25)
        self.assertEqual(result["metrics"]["Win rate %"], 0)
        self.assertEqual(result["metrics"]["Benchmark %"], 80)
        self.assertIsNone(result["metrics"]["Annualized return %"])
        self.assertEqual(result, run(self.bars, self.signals, 1, 0, 0))
        training, holdout = result["windows"]
        self.assertEqual(training["end"], holdout["start"])
        self.assertEqual(training["metrics"]["Net P&L USD"], 20000)
        self.assertEqual(holdout["metrics"]["Net P&L USD"], 0)
        self.assertIsNone(holdout["metrics"]["Sharpe"])
        self.assertIsNone(holdout["metrics"]["Sortino"])

    def test_costs_and_causality(self):
        result = run(self.bars, self.signals, 1, 100, 100)
        self.assertAlmostEqual(result["curve"][-1]["equity"], 100000/101/1.01*89.1*.99)
        self.bars[-1].update(close=1000, high=1000)
        self.assertEqual(result["curve"][:-1], run(self.bars,self.signals,1,100,100)["curve"][:-1])
        self.bars[-1]["time"] += 60000
        with self.assertRaises(ValueError):
            run(self.bars,self.signals,1,100,100)
