/**
 * Perps position math: liquidation price and what you lose when it hits.
 *
 * Model: isolated margin, linear (USDC-margined) perpetual. You post margin
 * M = notional / leverage. You are liquidated when equity falls to the
 * maintenance margin (mmr x position value at the mark price).
 *
 *   long : P_liq = E * (1 - 1/L) / (1 - mmr)
 *   short: P_liq = E * (1 + 1/L) / (1 + mmr)
 *
 * Venues add fees, funding and their own margin tiers, so this is an
 * estimate. The UI lets traders paste the exact liquidation price their venue
 * shows, and everything downstream uses that number instead.
 */
export type Side = "long" | "short";

export interface Position {
  side: Side;
  entry: number; // USD
  leverage: number; // e.g. 10
  notional: number; // USD size of the position
  mmr: number; // maintenance margin ratio, e.g. 0.005 = 0.5%
  liqOverride?: number | null; // exact liq price from the venue, if known
}

export interface VenuePreset {
  id: string;
  label: string;
  mmr: number;
  note: string;
}

/** Rough presets only. Traders should check their venue and override. */
export const VENUE_PRESETS: VenuePreset[] = [
  { id: "generic-050", label: "Typical Solana perp DEX (0.5% MMR)", mmr: 0.005, note: "Common maintenance level for SOL/BTC/ETH majors." },
  { id: "generic-100", label: "Conservative (1% MMR)", mmr: 0.01, note: "Use for smaller markets or higher margin tiers." },
  { id: "generic-300", label: "Tiered / large size (3% MMR)", mmr: 0.03, note: "Big positions often sit in higher maintenance tiers." },
];

export function margin(p: Position): number {
  return p.notional / p.leverage;
}

export function estimateLiqPrice(p: Pick<Position, "side" | "entry" | "leverage" | "mmr">): number {
  const { side, entry, leverage, mmr } = p;
  if (!(entry > 0) || !(leverage >= 1) || !(mmr >= 0) || mmr >= 1) return NaN;
  if (side === "long") return (entry * (1 - 1 / leverage)) / (1 - mmr);
  return (entry * (1 + 1 / leverage)) / (1 + mmr);
}

export function liqPrice(p: Position): number {
  if (p.liqOverride && p.liqOverride > 0) return p.liqOverride;
  return estimateLiqPrice(p);
}

/** Signed % move from spot to the liquidation price (negative = price must fall). */
export function distanceToLiq(p: Position, spot: number): number {
  return liqPrice(p) / spot - 1;
}

/** The barrier direction a cover market must have to pay out on this liquidation. */
export function coverDirection(side: Side): "down" | "up" {
  return side === "long" ? "down" : "up";
}

/** Is a position already past its liquidation price at this spot? */
export function isLiquidated(p: Position, spot: number): boolean {
  const lp = liqPrice(p);
  return p.side === "long" ? spot <= lp : spot >= lp;
}
