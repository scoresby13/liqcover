import { describe, it, expect } from "vitest";
import { DemoVenue } from "../src/sim/demoVenue";
import { findCovers, planCover } from "../src/core/cover";
import { minOutput, MICRO } from "../src/core/amm";
import { toCoverMarket } from "../src/chain/mapMarket";

describe("demo venue end to end", () => {
  it("buy cover, resolve YES, claim pays 1 per share", async () => {
    let t = 2_000_000_000;
    const v = new DemoVenue([{ asset: "SOL", spot: 140, sigma: 0.7 }], () => t);
    const ms = await v.listMarkets();
    expect(ms.length).toBe(20);
    const pos = { side: "long" as const, entry: 140, leverage: 8, notional: 800, mmr: 0.005 };
    const [c] = findCovers(ms, "SOL", pos, 140, 0.7, 86400, t);
    expect(c).toBeTruthy();
    const plan = planCover(pos, c, 1);
    const before = (await v.balances()).usdc;
    await v.buyCover(c.market, plan.quote!.usdcIn, minOutput(plan.quote!.sharesOut));
    const held = (await v.holdings())[c.market.key];
    expect(held).toBeGreaterThanOrEqual(100 * 0.999);
    const after = (await v.balances()).usdc;
    expect(before - after).toBeCloseTo(plan.premium, 6);
    // price moved up after the buy
    const m2 = (await v.listMarkets()).find((m) => m.key === c.market.key)!;
    expect(m2.pool.price).toBeGreaterThan(c.market.pool.price);
    t += 1000;
    v.resolve(c.market.key, "yes");
    await v.claim(m2);
    expect((await v.balances()).usdc).toBeCloseTo(after + held, 6);
    expect((await v.holdings())[c.market.key]).toBeUndefined();
  });
  it("slippage guard rejects a stale min output", async () => {
    const v = new DemoVenue([{ asset: "SOL", spot: 140, sigma: 0.7 }]);
    const [m] = await v.listMarkets();
    await expect(v.buyCover(m, 5 * MICRO, 1e15)).rejects.toThrow(/slippage/);
  });
});

describe("on-chain account mapping", () => {
  it("maps a Market account with a LiqCover name and skips others", () => {
    const bn = (n: number) => ({ toNumber: () => n });
    const q = (n: number) => BigInt(Math.round(n * 2 ** 48));
    const name = Array.from(new TextEncoder().encode("[LC] SOL dips to $120.00 by Dec 20 00:00 UTC"));
    while (name.length < 64) name.push(0);
    const acc = { marketId: bn(7), startTs: bn(100), endTs: bn(10_100), lZero: q(2), reserveYes: q(150), reserveNo: q(150), resolved: false, winningSide: 0, name };
    const m = toCoverMarket("PDA", acc, 100)!;
    expect(m).toMatchObject({ key: "PDA", marketId: 7, asset: "SOL", dir: "down", barrier: 120, endTs: 10_100 });
    expect(m.pool.lEff).toBeCloseTo(200, 6);
    expect(m.pool.price).toBeCloseTo(0.5, 6);
    expect(toCoverMarket("X", { ...acc, name: Array.from(new TextEncoder().encode("Quickstart")) }, 100)).toBeNull();
  });
});

describe("demo pricing", () => {
  it("opens every pool within 25% of the model price (or at the 1% floor)", async () => {
    const { touchProbability } = await import("../src/core/barrier");
    const t = 2_000_000_000;
    const v = new DemoVenue([{ asset: "SOL", spot: 114, sigma: 0.67 }, { asset: "BTC", spot: 90000, sigma: 0.45 }], () => t);
    for (const m of await v.listMarkets()) {
      const fair = touchProbability(m.asset === "SOL" ? 114 : 90000, m.barrier, m.asset === "SOL" ? 0.67 : 0.45, m.endTs - t);
      if (m.pool.price <= 0.0101) continue;
      const r = m.pool.price / fair;
      if (r < 0.749 || r > 1.251) throw new Error(`${m.name}: ${m.pool.price} vs ${fair}`);
    }
  });
});
