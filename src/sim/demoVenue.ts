/**
 * In-browser venue that runs the real pm-AMM curve (from @pm-amm/sdk/math)
 * against simulated pools, so the whole flow works with no wallet, no RPC
 * and no network. Clearly labelled "Demo" in the UI.
 */
import type { Venue, Balances } from "../venue";
import { CoverMarket, Asset, Dir, encodeName, ladder } from "../core/cover";
import { estimateSwapOutput } from "@pm-amm/sdk/math";
import { reservesAtPrice, poolState, FEE, MICRO } from "../core/amm";
import { touchProbability } from "../core/barrier";

interface SimPool {
  m: CoverMarket;
  lZero: number;
  price: number;
}

export interface SeedInput {
  asset: Asset;
  spot: number;
  sigma: number;
}

const DOWN = [0.05, 0.08, 0.12, 0.18, 0.25];
const UP = [0.05, 0.08, 0.12, 0.18, 0.25];

export class DemoVenue implements Venue {
  kind = "demo" as const;
  address = "demo-wallet";
  private usdc = 1_000;
  private pools = new Map<string, SimPool>();
  private yes = new Map<string, number>(); // raw units
  private nextId = 1;
  private now: () => number;

  constructor(seeds: SeedInput[], now: () => number = () => Math.floor(Date.now() / 1000)) {
    this.now = now;
    const t = this.now();
    for (const s of seeds) {
      for (const days of [3, 10]) {
        const endTs = Math.ceil((t + days * 86_400) / 3600) * 3600;
        ladder(s.spot, "down", DOWN).forEach((b) => this.add(s, "down", b, t, endTs));
        ladder(s.spot, "up", UP).forEach((b) => this.add(s, "up", b, t, endTs));
      }
    }
  }

  private add(s: SeedInput, dir: Dir, barrier: number, startTs: number, endTs: number, deposit = 400, price?: number) {
    // Demo pools open at the model price skewed by up to +/-25%, so some cover is cheap and some rich.
    const frac = (((Math.sin(barrier * 12.9898 + endTs * 0.0001) * 43758.5453) % 1) + 1) % 1;
    const skew = 0.75 + 0.5 * frac;
    const p = Math.min(0.99, Math.max(0.01, price ?? touchProbability(s.spot, barrier, s.sigma, endTs - startTs) * skew));
    // calibrate like the program: the first deposit sets max(x, y) = deposit
    const unit = reservesAtPrice(p, 1);
    const lEff0 = (deposit * MICRO) / Math.max(unit.x, unit.y);
    const lZero = lEff0 / Math.sqrt(endTs - startTs);
    const id = this.nextId++;
    const key = `demo-${id}`;
    const m: CoverMarket = {
      key,
      marketId: id,
      name: encodeName(s.asset, dir, barrier, endTs),
      asset: s.asset,
      dir,
      barrier,
      startTs,
      endTs,
      resolved: false,
      winningSide: 0,
      pool: { x: 0, y: 0, lEff: 0, price: p },
    };
    this.pools.set(key, { m, lZero, price: p });
    return key;
  }

  private snapshot(sp: SimPool): CoverMarket {
    const lEff = sp.lZero * Math.sqrt(Math.max(sp.m.endTs - this.now(), 1));
    const { x, y } = reservesAtPrice(sp.price, lEff);
    return { ...sp.m, pool: poolState(x, y, sp.lZero, sp.m.endTs, this.now()) };
  }

  explorer() {
    return null;
  }

  async balances(): Promise<Balances> {
    return { sol: 0, usdc: this.usdc };
  }

  async listMarkets() {
    return [...this.pools.values()].map((p) => this.snapshot(p));
  }

  async holdings() {
    const out: Record<string, number> = {};
    for (const [k, v] of this.yes) if (v > 0) out[k] = v / MICRO;
    return out;
  }

  async buyCover(m: CoverMarket, usdcInRaw: number, minOutRaw: number) {
    const sp = this.pools.get(m.key);
    if (!sp || sp.m.resolved) throw new Error("market closed");
    if (usdcInRaw / MICRO > this.usdc + 1e-9) throw new Error("not enough demo mUSDC");
    const s = this.snapshot(sp).pool;
    const q = estimateSwapOutput(s.x, s.y, s.lEff, usdcInRaw * (1 - FEE), "yes");
    if (q.output < minOutRaw) throw new Error("slippage: price moved, quote again");
    sp.price = q.priceAfter;
    this.usdc -= usdcInRaw / MICRO;
    this.yes.set(m.key, (this.yes.get(m.key) ?? 0) + q.output);
    return `demo-tx-${Date.now().toString(36)}`;
  }

  /** Demo only: settle a market by hand to show the claim flow. */
  resolve(key: string, side: "yes" | "no") {
    const sp = this.pools.get(key);
    if (!sp) return;
    sp.m = { ...sp.m, resolved: true, winningSide: side === "yes" ? 1 : 2 };
    sp.price = side === "yes" ? 0.9999 : 0.0001;
  }

  async claim(m: CoverMarket) {
    const sp = this.pools.get(m.key);
    if (!sp?.m.resolved) throw new Error("not resolved yet");
    const held = this.yes.get(m.key) ?? 0;
    if (sp.m.winningSide === 1) this.usdc += held / MICRO;
    this.yes.set(m.key, 0);
    return `demo-claim-${Date.now().toString(36)}`;
  }

  canCreate() {
    return true;
  }

  async createMarket(asset: Asset, dir: Dir, barrier: number, endTs: number, initialPriceBps: number, depositUsdc: number) {
    if (depositUsdc > this.usdc) throw new Error("not enough demo mUSDC");
    this.usdc -= depositUsdc;
    return this.add({ asset, spot: 0, sigma: 0 }, dir, barrier, this.now(), endTs, depositUsdc, initialPriceBps / 10_000);
  }
}
