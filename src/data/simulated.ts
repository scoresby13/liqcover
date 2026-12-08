/**
 * Deterministic simulated hourly path, used only when no price API is
 * reachable (offline demo). Always labelled as simulated in the UI.
 */
import type { Candle } from "../core/barrier";
import type { Asset } from "../core/cover";

const BASE: Record<Asset, { start: number; vol: number }> = {
  SOL: { start: 140, vol: 0.7 },
  BTC: { start: 92_000, vol: 0.45 },
  ETH: { start: 3_100, vol: 0.6 },
};

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function simulatedCandles(asset: Asset, hours = 24 * 14, endSec = Math.floor(Date.now() / 3_600_000) * 3600): Candle[] {
  const { start, vol } = BASE[asset];
  const r = rng(asset.charCodeAt(0) * 7919);
  const sd = vol / Math.sqrt(365 * 24);
  const out: Candle[] = [];
  let p = start;
  for (let i = hours; i > 0; i--) {
    // Box-Muller
    const z = Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
    const o = p;
    const c = o * Math.exp(sd * z - (sd * sd) / 2);
    const wiggle = Math.abs(sd * 0.6 * (r() - 0.2));
    out.push({ t: endSec - i * 3600, o, c, h: Math.max(o, c) * (1 + wiggle), l: Math.min(o, c) * (1 - wiggle) });
    p = c;
  }
  return out;
}
