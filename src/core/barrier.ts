/**
 * Probability that a price touches a barrier before a deadline.
 *
 * Two estimates, shown side by side so a trader can judge the cover price:
 *  1. Model: driftless geometric Brownian motion. By the reflection
 *     principle, P(touch) = 2 * Phi(-|ln(B/S)| / (sigma * sqrt(T))).
 *  2. History: in the recent candles, how often did a move of the same size
 *     happen within the same horizon, starting from any candle.
 */
export interface Candle {
  t: number; // unix seconds, candle open
  o: number;
  h: number;
  l: number;
  c: number;
}

const SECONDS_PER_YEAR = 365 * 24 * 3600;

/** Standard normal CDF (Abramowitz-Stegun 7.1.26, |err| < 1.5e-7). */
export function normCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * y);
}

/** Model probability of touching `barrier` from `spot` within `seconds`. */
export function touchProbability(spot: number, barrier: number, sigmaAnnual: number, seconds: number): number {
  if (!(spot > 0) || !(barrier > 0)) return NaN;
  if (seconds <= 0) return 0;
  const d = Math.abs(Math.log(barrier / spot));
  if (d === 0) return 1;
  const s = sigmaAnnual * Math.sqrt(seconds / SECONDS_PER_YEAR);
  if (!(s > 0)) return 0;
  return Math.min(1, 2 * normCdf(-d / s));
}

/** Annualised realised volatility from close-to-close log returns. */
export function realizedVol(candles: Candle[]): number {
  if (candles.length < 3) return NaN;
  const rets: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const a = candles[i - 1].c;
    const b = candles[i].c;
    if (a > 0 && b > 0) rets.push(Math.log(b / a));
  }
  const n = rets.length;
  const mean = rets.reduce((s, r) => s + r, 0) / n;
  const varc = rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (n - 1);
  const step = medianStep(candles);
  return Math.sqrt(varc) * Math.sqrt(SECONDS_PER_YEAR / step);
}

export function medianStep(candles: Candle[]): number {
  const d: number[] = [];
  for (let i = 1; i < candles.length; i++) d.push(candles[i].t - candles[i - 1].t);
  d.sort((x, y) => x - y);
  return d[Math.floor(d.length / 2)] || 3600;
}

/**
 * Empirical touch frequency: the share of start candles from which the price
 * moved by `movePct` (e.g. -0.12 = fell 12%) within `seconds`, judged on
 * candle highs and lows. Start candles without a full window are skipped.
 */
export function historicalTouchRate(candles: Candle[], movePct: number, seconds: number): { rate: number; samples: number } {
  if (candles.length < 2 || movePct === 0) return { rate: NaN, samples: 0 };
  const step = medianStep(candles);
  const win = Math.max(1, Math.round(seconds / step));
  let hits = 0;
  let samples = 0;
  for (let i = 0; i + win < candles.length; i++) {
    const start = candles[i].c;
    const target = start * (1 + movePct);
    let hit = false;
    for (let j = i + 1; j <= i + win; j++) {
      if (movePct < 0 ? candles[j].l <= target : candles[j].h >= target) {
        hit = true;
        break;
      }
    }
    samples++;
    if (hit) hits++;
  }
  return { rate: samples ? hits / samples : NaN, samples };
}

/** Did the price touch the barrier inside [from, to]? Used by the resolver. */
export function touched(candles: Candle[], barrier: number, dir: "down" | "up", from: number, to: number): boolean {
  return candles.some((k) => k.t + 1 > from && k.t <= to && (dir === "down" ? k.l <= barrier : k.h >= barrier));
}
