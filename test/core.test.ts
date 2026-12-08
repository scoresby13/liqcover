import { describe, it, expect } from "vitest";
import { estimateLiqPrice, liqPrice, margin, isLiquidated, Position } from "../src/core/perps";
import { touchProbability, normCdf, realizedVol, historicalTouchRate, touched, Candle } from "../src/core/barrier";
import { encodeName, parseName, decodeName, findCovers, planCover, ladder, CoverMarket } from "../src/core/cover";
import { reservesAtPrice, poolState, quoteBuyYes, usdcForShares, MICRO } from "../src/core/amm";
import { priceFromReserves } from "@pm-amm/sdk/math";
import { simulatedCandles } from "../src/data/simulated";
import { candlesFromCoinbase, candlesFromCoinGecko } from "../src/data/prices";

const long10: Position = { side: "long", entry: 100, leverage: 10, notional: 1000, mmr: 0.005 };

describe("perps", () => {
  it("long and short liquidation prices", () => {
    expect(estimateLiqPrice(long10)).toBeCloseTo((100 * 0.9) / 0.995, 6); // 90.45
    expect(estimateLiqPrice({ ...long10, side: "short" })).toBeCloseTo((100 * 1.1) / 1.005, 6); // 109.45
  });
  it("zero mmr long at 10x liquidates at -10%", () => {
    expect(estimateLiqPrice({ ...long10, mmr: 0 })).toBeCloseTo(90, 9);
  });
  it("override wins, margin is notional/leverage", () => {
    expect(liqPrice({ ...long10, liqOverride: 91.2 })).toBe(91.2);
    expect(margin(long10)).toBe(100);
    expect(isLiquidated(long10, 90)).toBe(true);
    expect(isLiquidated(long10, 95)).toBe(false);
  });
  it("rejects nonsense", () => {
    expect(estimateLiqPrice({ ...long10, leverage: 0.5 })).toBeNaN();
  });
});

describe("barrier probability", () => {
  it("normCdf", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6);
    expect(normCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(normCdf(-1.96)).toBeCloseTo(0.025, 3);
  });
  it("reflection principle: touch prob is twice the end-below prob", () => {
    const s = 0.8 * Math.sqrt(7 / 365);
    expect(touchProbability(100, 90, 0.8, 7 * 86400)).toBeCloseTo(2 * normCdf(Math.log(0.9) / s), 9);
  });
  it("monotone in distance and time", () => {
    const a = touchProbability(100, 95, 0.7, 86400);
    const b = touchProbability(100, 90, 0.7, 86400);
    const c = touchProbability(100, 90, 0.7, 7 * 86400);
    expect(a).toBeGreaterThan(b);
    expect(c).toBeGreaterThan(b);
    expect(touchProbability(100, 90, 0.7, 0)).toBe(0);
  });
  it("realised vol recovers the simulated vol roughly", () => {
    const v = realizedVol(simulatedCandles("SOL", 24 * 60));
    expect(v).toBeGreaterThan(0.55);
    expect(v).toBeLessThan(0.85);
  });
  it("historical touch rate and touched()", () => {
    const k: Candle[] = [100, 99, 97, 98, 94, 96, 99].map((c, i) => ({ t: i * 3600, o: c, h: c + 0.5, l: c - 0.5, c }));
    const r = historicalTouchRate(k, -0.03, 2 * 3600);
    expect(r.samples).toBe(5);
    expect(r.rate).toBeCloseTo(3 / 5, 9); // starts at 100, 97 and 98 hit a 3% drop within 2 candles
    expect(touched(k, 94, "down", 0, 6 * 3600)).toBe(true);
    expect(touched(k, 93, "down", 0, 6 * 3600)).toBe(false);
    expect(touched(k, 100.4, "up", 0, 6 * 3600)).toBe(true);
  });
});

describe("market names", () => {
  it("round-trips and fits 64 bytes", () => {
    const end = Date.UTC(2026, 11, 20, 0, 0) / 1000;
    const n = encodeName("SOL", "down", 118.5, end);
    expect(n).toBe("[LC] SOL dips to $118.50 by Dec 20 00:00 UTC");
    expect(parseName(n)).toEqual({ asset: "SOL", dir: "down", barrier: 118.5 });
    const b = encodeName("BTC", "up", 104000, end);
    expect(parseName(b)).toEqual({ asset: "BTC", dir: "up", barrier: 104000 });
    expect(new TextEncoder().encode(b).length).toBeLessThanOrEqual(64);
    expect(parseName("Will BTC top $200k?")).toBeNull();
  });
  it("decodes zero-padded on-chain names", () => {
    const bytes = Array.from(new TextEncoder().encode("[LC] ETH rises to $3400.00 by Dec 09 00:00 UTC"));
    while (bytes.length < 64) bytes.push(0);
    expect(decodeName(bytes)).toBe("[LC] ETH rises to $3400.00 by Dec 09 00:00 UTC");
  });
  it("ladder rounds to ticks", () => {
    expect(ladder(140, "down", [0.1])).toEqual([126]);
    expect(ladder(92000, "up", [0.05])).toEqual([96600]);
  });
});

describe("amm helpers", () => {
  it("reservesAtPrice inverts priceFromReserves", () => {
    for (const p of [0.03, 0.2, 0.5, 0.81]) {
      const { x, y } = reservesAtPrice(p, 1234);
      expect(priceFromReserves(x, y, 1234)).toBeCloseTo(p, 3);
    }
  });
  it("buying YES costs more than the spot price and moves the price up", () => {
    const L = 400 * MICRO;
    const { x, y } = reservesAtPrice(0.2, L);
    const s = { x, y, lEff: L, price: 0.2 };
    const q = quoteBuyYes(s, 10 * MICRO);
    expect(q.avgPrice).toBeGreaterThan(0.2);
    expect(q.priceAfter).toBeGreaterThan(0.2);
  });
  it("usdcForShares finds the minimal input", () => {
    const L = 400 * MICRO;
    const { x, y } = reservesAtPrice(0.2, L);
    const s = { x, y, lEff: L, price: 0.2 };
    const q = usdcForShares(s, 50 * MICRO, 5000 * MICRO)!;
    expect(q.sharesOut).toBeGreaterThanOrEqual(50 * MICRO);
    expect(quoteBuyYes(s, q.usdcIn * 0.99).sharesOut).toBeLessThan(50 * MICRO);
    expect(usdcForShares(s, 1e12 * MICRO, 10 * MICRO)).toBeNull();
  });
  it("poolState uses L0*sqrt(T-t)", () => {
    const st = poolState(1, 1, 2, 1000 + 100, 1000);
    expect(st.lEff).toBeCloseTo(20, 9);
    expect(st.price).toBeCloseTo(0.5, 6);
  });
});

describe("finding and sizing cover", () => {
  const now = 1_000_000;
  const mk = (key: string, dir: "down" | "up", barrier: number, days: number, price: number): CoverMarket => {
    const L = 400 * MICRO;
    const { x, y } = reservesAtPrice(price, L);
    return { key, marketId: 1, name: key, asset: "SOL", dir, barrier, startTs: now, endTs: now + days * 86400, resolved: false, winningSide: 0, pool: { x, y, lEff: L, price } };
  };
  const ms = [mk("a", "down", 92, 3, 0.2), mk("b", "down", 95, 3, 0.35), mk("c", "down", 88, 3, 0.1), mk("d", "down", 92, 1, 0.12), mk("e", "up", 110, 3, 0.2)];
  it("only markets that pay before liquidation, closest first", () => {
    const c = findCovers(ms, "SOL", long10, 100, 0.8, 3 * 86400, now);
    expect(c.map((x) => x.market.key)).toEqual(["a", "b"]); // c is past liq (88 < 90.45), d too short, e wrong side
  });
  it("short positions use rises-to markets", () => {
    const c = findCovers(ms, "SOL", { ...long10, side: "short" }, 100, 0.8, 86400, now);
    expect(c.map((x) => x.market.key)).toEqual([]); // 110 > liq 109.45: would pay after liquidation
    const c2 = findCovers([mk("f", "up", 108, 3, 0.2)], "SOL", { ...long10, side: "short" }, 100, 0.8, 86400, now);
    expect(c2.map((x) => x.market.key)).toEqual(["f"]);
  });
  it("plan pays back the margin when liquidated", () => {
    const [c] = findCovers(ms, "SOL", long10, 100, 0.8, 3 * 86400, now);
    const p = planCover(long10, c, 1);
    expect(p.quote!.sharesOut / MICRO).toBeGreaterThanOrEqual(100);
    expect(p.premium).toBeGreaterThan(20); // at least the 20% price
    expect(p.premium).toBeLessThan(40);
    expect(p.netIfLiquidated).toBeCloseTo(p.quote!.sharesOut / MICRO - p.premium - 100, 9);
  });
});

describe("price parsers", () => {
  it("coinbase rows are sorted ascending", () => {
    const k = candlesFromCoinbase([[200, 1, 3, 2, 2.5, 9], [100, 1, 2, 1.5, 1.8, 9]]);
    expect(k.map((c) => c.t)).toEqual([100, 200]);
    expect(k[1]).toMatchObject({ l: 1, h: 3, o: 2, c: 2.5 });
  });
  it("coingecko prices become candles", () => {
    expect(candlesFromCoinGecko({ prices: [[1000_000, 5]] })[0]).toEqual({ t: 1000, o: 5, h: 5, l: 5, c: 5 });
  });
});
