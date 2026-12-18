"""Deterministic, close-only research signals. No execution or portfolio state."""
import json
import math
import statistics
import sys

DEFAULTS = {
    "Crossover": {"fast": 5, "slow": 20},
    "Momentum": {"period": 10},
    "Mean reversion": {"period": 20, "deviation": 2},
    "RSI": {"period": 14, "lower": 30, "upper": 70},
    "Pairs correlation": {"period": 20},
    "Rebalance": {"period": 10, "weight": 50},
}


def validate(template, params, series):
    if not isinstance(template, str) or template not in DEFAULTS:
        raise ValueError("Unknown template")
    if not isinstance(params, dict) or params.keys() != DEFAULTS[template].keys():
        raise ValueError("Incorrect parameter names")
    for key, value in params.items():
        low, high = {"weight": (1, 99), "deviation": (1, 5),
                     "lower": (1, 98), "upper": (2, 99)}.get(key, (2, 200))
        if type(value) is not int or not low <= value <= high:
            raise ValueError(f"{key} must be an integer from {low} to {high}")
    if template == "Crossover" and params["fast"] >= params["slow"]:
        raise ValueError("Fast must be shorter than slow")
    if template == "RSI" and params["lower"] >= params["upper"]:
        raise ValueError("Lower must be below upper")
    count = 2 if template in ("Pairs correlation", "Rebalance") else 1
    if len(series) != count:
        raise ValueError(f"Select {count} distinct assets")
    size = len(series[0])
    minimum = params.get("period", params.get("slow")) + (template != "Mean reversion")
    if not minimum <= size <= 720:
        raise ValueError(f"Choose at least {minimum} bars, up to 720")
    for prices in series:
        if len(prices) != size or any(type(x) not in (int, float) or
                                       not math.isfinite(x) or x <= 0 for x in prices):
            raise ValueError("Expected aligned positive closes")


def evaluate(template, params, series):
    validate(template, params, series)
    period = params.get("period", params.get("slow"))
    result = []
    previous = None
    for i in range(len(series[0])):
        if i < period - 1:
            result.append(None)
            continue
        window = series[0][i + 1 - period:i + 1]
        close = window[-1]
        signal = "Hold"
        if template == "Crossover":
            value = statistics.fmean(window[-params["fast"]:]) - statistics.fmean(window)
            if previous is not None:
                if previous <= 0 < value:
                    signal = "Buy"
                elif previous >= 0 > value:
                    signal = "Sell"
            previous = value
        elif template == "Mean reversion":
            spread = statistics.pstdev(window)
            value = (close - statistics.fmean(window)) / spread if spread else None
            if value is not None:
                if value <= -params["deviation"]:
                    signal = "Buy"
                elif value >= params["deviation"]:
                    signal = "Sell"
        elif i < period:
            result.append(None)
            continue
        elif template == "Momentum":
            value = 100 * (close / series[0][i - period] - 1)
            signal = "Buy" if value > 0 else "Sell" if value < 0 else "Hold"
        elif template == "RSI":
            changes = [series[0][j] - series[0][j - 1] for j in range(i - period + 1, i + 1)]
            total = sum(map(abs, changes))
            value = 100 * sum(max(x, 0) for x in changes) / total if total else None
            if value is not None:
                if value <= params["lower"]:
                    signal = "Buy"
                elif value >= params["upper"]:
                    signal = "Sell"
        elif template == "Pairs correlation":
            returns = [[prices[j] / prices[j - 1] - 1 for j in range(i - period + 1, i + 1)]
                       for prices in series]
            try:
                value = statistics.correlation(*returns)
            except statistics.StatisticsError:
                value = None
            signal = "Observe"
        else:
            if i % period:
                result.append(None)
                continue
            target = params["weight"] / 100
            first = target * close / series[0][i - period]
            second = (1 - target) * series[1][i] / series[1][i - period]
            value = 100 * (target - first / (first + second))
            signal = "Increase first" if value > 0 else "Reduce first" if value < 0 else "Hold"
        result.append({"signal": signal if value is not None else "Undefined",
                       "value": round(value, 8) if value is not None else None})
    return result


if __name__ == "__main__":
    request = json.load(sys.stdin)
    try:
        print(json.dumps(evaluate(**request), allow_nan=False))
    except ValueError as error:
        print(json.dumps({"error": str(error)}))
