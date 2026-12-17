export type Bar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export function aggregate(input: Bar[], minutes: number) {
  const bars: Bar[] = [];
  const span = minutes * 60000;
  for (let i = 0; i + minutes <= input.length; i++) {
    const first = input[i];
    if (first.time % span !== 0) continue;
    const group = input.slice(i, i + minutes);
    if (group.some((bar, index) => bar.time !== first.time + index * 60000))
      continue;
    bars.push({
      ...first,
      close: group[minutes - 1].close,
      high: Math.max(...group.map((b) => b.high)),
      low: Math.min(...group.map((b) => b.low)),
      volume: group.reduce((sum, b) => sum + b.volume, 0),
    });
  }
  return bars;
}
export function study(bars: Bar[], minutes: number) {
  let prices: number[] = [];
  let ema: number | undefined;
  let gain = 0,
    loss = 0;
  return bars.map((bar, i) => {
    if (i && bar.time - bars[i - 1].time !== minutes * 60000) {
      prices = [];
      ema = undefined;
      gain = loss = 0;
    }
    const delta = bar.close - (prices.at(-1) ?? bar.close);
    prices.push(bar.close);
    const positive = Math.max(delta, 0),
      negative = Math.max(-delta, 0);
    if (prices.length <= 15) {
      gain += positive / 14;
      loss += negative / 14;
    } else {
      gain = (gain * 13 + positive) / 14;
      loss = (loss * 13 + negative) / 14;
    }
    const rsi =
      prices.length <= 14 || gain + loss === 0
        ? undefined
        : (100 * gain) / (gain + loss);
    const sma =
      prices.length >= 20
        ? prices.slice(-20).reduce((a, b) => a + b, 0) / 20
        : undefined;
    ema = ema === undefined ? sma : ema + ((bar.close - ema) * 2) / 21;
    return { ...bar, sma, ema, rsi };
  });
}
