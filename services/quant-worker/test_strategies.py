import unittest
from strategies import DEFAULTS, evaluate


class Strategies(unittest.TestCase):
    def test_examples(self):
        self.assertEqual(evaluate("Momentum", {"period": 2}, [[10, 11, 12]])[-1]["value"], 20)
        self.assertEqual(evaluate("Crossover", {"fast": 2, "slow": 3}, [[3, 2, 1, 6]])[-1]["signal"], "Buy")
        self.assertEqual(evaluate("RSI", DEFAULTS["RSI"], [list(range(1, 16))])[-1]["value"], 100)
        self.assertEqual(evaluate("Mean reversion", DEFAULTS["Mean reversion"], [[10]*19+[1]])[-1]["signal"], "Buy")
        prices = [10, 12, 11, 14]
        self.assertEqual(evaluate("Pairs correlation", {"period": 3}, [prices, prices])[-1]["value"], 1)
        self.assertAlmostEqual(evaluate("Rebalance", {"period": 2, "weight": 50},
                                       [[1, 1, 2], [1, 1, 1]])[-1]["value"], -100/6)

    def test_causality_and_replay(self):
        for name, params in DEFAULTS.items():
            count = 2 if name in ("Pairs correlation", "Rebalance") else 1
            series = [[10+i%7 for i in range(45)]] * count
            expected = evaluate(name, params, series)
            self.assertEqual(expected, evaluate(name, params, series))
            self.assertEqual(expected, evaluate(name, params, [s+[100000] for s in series])[:-1])

    def test_invalid(self):
        for params in [{"period": True}, {"period": 30}, {"period": -1}, {"code": "x"}]:
            with self.assertRaises(ValueError):
                evaluate("Momentum", params, [[1, 2, 3]])
        with self.assertRaises(ValueError):
            evaluate("Crossover", {"fast": 3, "slow": 2}, [[1, 2, 3, 4]])
