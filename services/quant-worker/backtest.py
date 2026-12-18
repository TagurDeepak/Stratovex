"""Long-only, next-open simulation of frozen directional signals."""
import json
import math
import statistics
import sys
from decimal import Decimal as D

INITIAL = D("100000")


def metrics(curve, trades, wins, minutes):
    values = [100000] + [point["equity"] for point in curve]
    returns = [b / a - 1 for a, b in zip(values, values[1:])]
    annual = 365 * 1440 / minutes
    volatility = statistics.stdev(returns) if len(returns) > 1 else None
    mean = statistics.fmean(returns)
    downside = math.sqrt(statistics.fmean(min(r, 0)**2 for r in returns))
    peak = values[0]
    drawdown = 0
    for value in values:
        peak = max(peak, value)
        drawdown = max(drawdown, 1 - value / peak)
    exits = sum(t["side"] == "Sell" for t in trades)
    multiple = values[-1] / values[0]
    benchmark = curve[-1]["benchmark"] / values[0] - 1
    return {
        "Net P&L USD": values[-1] - values[0],
        "Return %": (multiple - 1) * 100,
        "Benchmark %": benchmark * 100,
        "Excess return pp": (multiple - 1 - benchmark) * 100,
        "Annualized return %": (multiple ** (annual / len(returns)) - 1) * 100
        if len(returns) >= annual else None,
        "Annual volatility %": volatility * math.sqrt(annual) * 100 if volatility is not None else None,
        "Sharpe": mean / volatility * math.sqrt(annual) if volatility else None,
        "Sortino": mean / downside * math.sqrt(annual) if downside else None,
        "Max drawdown %": drawdown * 100,
        "Win rate %": wins / exits * 100 if exits else None,
        "Fills": len(trades),
        "Fees USD": sum(t["fee"] for t in trades),
        "Slippage USD": sum(t["slippage"] for t in trades),
    }


def simulate(bars, signals, minutes, fee_bps, slip_bps, start=0, stop=None):
    fee_rate = D(fee_bps) / 10000
    slip = D(slip_bps) / 10000
    cash, units, basis = INITIAL, D(0), D(0)
    curve, trades = [], []
    wins = 0
    benchmark_units = INITIAL / D(str(bars[start]["open"]))
    for i in range(start, stop or len(bars)):
        bar = bars[i]
        opening = D(str(bar["open"]))
        close = D(str(bar["close"]))
        previous = signals[i - 1] if i else None
        side = previous["signal"] if previous else None
        if (side == "Buy" and not units) or (side == "Sell" and units):
            if side == "Buy":
                price = opening * (1 + slip)
                units = cash / (price * (1 + fee_rate))
                quantity = units
                basis, cash = cash, D(0)
            else:
                price = opening * (1 - slip)
                quantity, units = units, D(0)
                cash = quantity * price * (1 - fee_rate)
                wins += cash > basis
            trades.append(dict(time=bar["time"], side=side, quantity=float(quantity),
                               price=float(price), fee=float(quantity * price * fee_rate),
                               slippage=float(quantity * opening * slip)))
        curve.append(dict(time=bar["time"] + minutes * 60000, equity=float(cash + units * close),
                          benchmark=float(benchmark_units * close)))
    return dict(curve=curve, trades=trades, metrics=metrics(curve, trades, wins, minutes))


def run(bars, signals, minutes, fee, slip):
    if not 4 <= len(bars) <= 720 or len(signals) != len(bars):
        raise ValueError("Invalid window")
    for i, bar in enumerate(bars):
        if (bar["time"] != bars[0]["time"] + i * minutes * 60000
                or not 0 < bar["low"] <= min(bar["open"], bar["close"])
                or bar["high"] < max(bar["open"], bar["close"]) or bar["volume"] < 0):
            raise ValueError("Invalid candle")
    args = bars, signals, minutes, fee, slip
    report = simulate(*args)
    report["assumptions"] = dict(initialUSD=100000, frequencyMinutes=minutes,
                                feeBps=fee, slippageBps=slip, daysPerYear=365,
                                riskFreeRate=0, benchmark="Gross buy and hold",
                                execution="Long only, all in or flat at next open",
                                liquidity="Full fill, no volume limit", finalMark="Close")
    split = len(bars) * 7 // 10
    report["windows"] = [
        dict(start=bars[a]["time"], end=bars[b-1]["time"] + minutes * 60000,
             metrics=simulate(*args, a, b)["metrics"])
        for a, b in [(0, split), (split, len(bars))]
    ]
    return report


if __name__ == "__main__":
    print(json.dumps(run(**json.load(sys.stdin)), allow_nan=False))
