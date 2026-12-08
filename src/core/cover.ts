/**
 * Liquidation cover = a YES share in a price-barrier market on pm-AMM.
 *
 * "[LC] SOL dips to $118.50 by Dec 20 00:00 UTC" resolves YES if SOL/USD
 * trades at or below $118.50 at any time between the market's start and end.
 * A long perp liquidated at $117 is covered by any "dips to" market whose
 * barrier is at or above $117 (it must touch the barrier before it can reach
 * the liquidation price), as long as the market lasts long enough.
 */
import { Position, coverDirection, liqPrice, margin } from "./perps";
import { touchProbability } from "./barrier";
import { PoolState, usdcForShares, BuyQuote, MICRO } from "./amm";

export type Asset = "SOL" | "BTC" | "ETH";
export const ASSETS: Asset[] = ["SOL", "BTC", "ETH"];
export type Dir = "down" | "up";

export interface CoverMarket {
  key: string; // market PDA (base58) or sim id
  marketId: number;
  name: string;
  asset: Asset;
  dir: Dir;
  barrier: number;
  startTs: number;
  endTs: number;
  resolved: boolean;
  winningSide: number; // 0 open, 1 YES, 2 NO
  pool: PoolState;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function fmtBarrier(b: number): string {
  return b >= 1000 ? b.toFixed(0) : b.toFixed(2);
}

export function fmtUtc(ts: number): string {
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${MONTHS[d.getUTCMonth()]} ${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

/** On-chain market name, at most 64 bytes. */
export function encodeName(asset: Asset, dir: Dir, barrier: number, endTs: number): string {
  const verb = dir === "down" ? "dips to" : "rises to";
  const name = `[LC] ${asset} ${verb} $${fmtBarrier(barrier)} by ${fmtUtc(endTs)}`;
  if (new TextEncoder().encode(name).length > 64) throw new Error("market name over 64 bytes");
  return name;
}

const NAME_RE = /^\[LC\] (SOL|BTC|ETH) (dips to|rises to) \$([0-9]+(?:\.[0-9]+)?) by /;

export function parseName(name: string): { asset: Asset; dir: Dir; barrier: number } | null {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  return { asset: m[1] as Asset, dir: m[2] === "dips to" ? "down" : "up", barrier: Number(m[3]) };
}

/** Decode the fixed 64-byte name field of a Market account. */
export function decodeName(bytes: number[] | Uint8Array): string {
  const arr = Array.from(bytes);
  const end = arr.indexOf(0);
  return new TextDecoder().decode(Uint8Array.from(end === -1 ? arr : arr.slice(0, end))).trim();
}

export interface Candidate {
  market: CoverMarket;
  gapToLiq: number; // how far the barrier sits before liquidation, as % of liq price
  fair: number; // model touch probability over the market's remaining life
}

/**
 * Markets that pay out no later than the position would be liquidated, and
 * that stay open at least `horizonSecs`. Best first: barrier closest to the
 * liquidation price (the cheapest cover that still always pays).
 */
export function findCovers(
  markets: CoverMarket[],
  asset: Asset,
  pos: Position,
  spot: number,
  sigma: number,
  horizonSecs: number,
  nowSec: number,
): Candidate[] {
  const dir = coverDirection(pos.side);
  const lp = liqPrice(pos);
  return markets
    .filter((m) => m.asset === asset && m.dir === dir && !m.resolved && m.endTs >= nowSec + horizonSecs)
    .filter((m) => (dir === "down" ? m.barrier >= lp && m.barrier < spot : m.barrier <= lp && m.barrier > spot))
    .map((m) => ({
      market: m,
      gapToLiq: Math.abs(m.barrier / lp - 1),
      fair: touchProbability(spot, m.barrier, sigma, m.endTs - nowSec),
    }))
    .sort((a, b) => a.gapToLiq - b.gapToLiq || a.market.endTs - b.market.endTs);
}

export interface CoverPlan {
  payoutTarget: number; // mUSDC paid if the barrier is touched
  quote: BuyQuote | null; // raw units
  premium: number; // mUSDC (human)
  premiumPctOfMargin: number;
  netIfLiquidated: number; // payout - premium - margin lost (human mUSDC)
  netIfSafe: number; // -premium
  verdict: "cheap" | "fair" | "rich" | "n/a";
}

/** Size the cover so a touch pays `coverPct` of the margin you would lose. */
export function planCover(pos: Position, c: Candidate, coverPct: number, maxUsdc = 5_000): CoverPlan {
  const m = margin(pos);
  const payoutTarget = m * coverPct;
  const quote = usdcForShares(c.market.pool, payoutTarget * MICRO, maxUsdc * MICRO);
  const premium = quote ? quote.usdcIn / MICRO : NaN;
  const ratio = c.market.pool.price / c.fair;
  const verdict = !isFinite(ratio) ? "n/a" : ratio < 0.85 ? "cheap" : ratio > 1.15 ? "rich" : "fair";
  return {
    payoutTarget,
    quote,
    premium,
    premiumPctOfMargin: premium / m,
    netIfLiquidated: quote ? quote.sharesOut / MICRO - premium - m : NaN,
    netIfSafe: -premium,
    verdict,
  };
}

/** Barrier ladder the keeper seeds: % moves from spot, rounded to a tidy tick. */
export function ladder(spot: number, dir: Dir, pcts: number[]): number[] {
  const tick = spot >= 10_000 ? 100 : spot >= 1_000 ? 10 : spot >= 100 ? 0.5 : 0.05;
  return pcts.map((p) => {
    const raw = spot * (dir === "down" ? 1 - p : 1 + p);
    return Math.round(raw / tick) * tick;
  });
}
