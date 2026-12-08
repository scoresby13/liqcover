/**
 * pm-AMM pricing helpers on top of @pm-amm/sdk/math.
 *
 * All amounts here are RAW 6-decimal units (1 mUSDC = 1_000_000), the same
 * units the on-chain reserves and `send.swap` use. Every USDC->YES buy pays a
 * 2% fee on the input, which `estimateSwapOutput` ignores, so we quote on
 * 98% of the input (as the pm-AMM quickstart does).
 */
import { estimateSwapOutput, priceFromReserves, phiInv, phi, capitalPhi } from "@pm-amm/sdk/math";

export const FEE = 0.02;
export const MICRO = 1_000_000;

export interface PoolState {
  x: number; // reserveYes
  y: number; // reserveNo
  lEff: number;
  price: number; // YES price, 0..1
}

export function poolState(x: number, y: number, lZero: number, endTs: number, nowSec: number): PoolState {
  const lEff = lZero * Math.sqrt(Math.max(endTs - nowSec, 1));
  return { x, y, lEff, price: lEff > 0 ? priceFromReserves(x, y, lEff) : NaN };
}

/** Reserves that put the pool at `price` for a given L_eff (inverse of priceFromReserves). */
export function reservesAtPrice(price: number, lEff: number): { x: number; y: number } {
  const z = phiInv(price);
  const y = lEff * (z * capitalPhi(z) + phi(z));
  return { x: y - lEff * z, y };
}

export interface BuyQuote {
  usdcIn: number;
  sharesOut: number;
  avgPrice: number; // USDC paid per YES share, fee included
  priceAfter: number;
}

export function quoteBuyYes(s: PoolState, usdcIn: number): BuyQuote {
  if (!(usdcIn > 0)) return { usdcIn: 0, sharesOut: 0, avgPrice: NaN, priceAfter: s.price };
  const q = estimateSwapOutput(s.x, s.y, s.lEff, usdcIn * (1 - FEE), "yes");
  return { usdcIn, sharesOut: q.output, avgPrice: q.output > 0 ? usdcIn / q.output : NaN, priceAfter: q.priceAfter };
}

/**
 * Smallest USDC input that buys at least `shares` YES, by bisection. Returns
 * null when the pool cannot deliver that many within `maxUsdc` (too shallow,
 * or the price would run to ~100%).
 */
export function usdcForShares(s: PoolState, shares: number, maxUsdc: number): BuyQuote | null {
  if (!(shares > 0)) return quoteBuyYes(s, 0);
  const top = quoteBuyYes(s, maxUsdc);
  if (top.sharesOut < shares) return null;
  let lo = 0;
  let hi = maxUsdc;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (quoteBuyYes(s, mid).sharesOut >= shares) hi = mid;
    else lo = mid;
  }
  return quoteBuyYes(s, Math.ceil(hi));
}

/** min_output for a swap, with slippage room (reserves are stale until the swap accrues). */
export function minOutput(sharesOut: number, slippage = 0.03): number {
  return Math.max(0, Math.floor(sharesOut * (1 - slippage)));
}
