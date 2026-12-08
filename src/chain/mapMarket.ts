/** Map a decoded pm-AMM Market account to a LiqCover market (null if it is not one). */
import { i80f48ToNumber } from "@pm-amm/sdk/math";
import { CoverMarket, decodeName, parseName } from "../core/cover";
import { poolState } from "../core/amm";

export type RawMarket = {
  marketId: { toNumber(): number };
  startTs: { toNumber(): number };
  endTs: { toNumber(): number };
  lZero: unknown;
  reserveYes: unknown;
  reserveNo: unknown;
  resolved: boolean;
  winningSide: number;
  name: number[];
};

export function toCoverMarket(key: string, a: RawMarket, nowSec: number): CoverMarket | null {
  const name = decodeName(a.name);
  const parsed = parseName(name);
  if (!parsed) return null;
  const endTs = a.endTs.toNumber();
  const num = (v: unknown) => i80f48ToNumber(v as bigint);
  return {
    key,
    marketId: a.marketId.toNumber(),
    name,
    ...parsed,
    startTs: a.startTs.toNumber(),
    endTs,
    resolved: a.resolved,
    winningSide: a.winningSide,
    pool: poolState(num(a.reserveYes), num(a.reserveNo), num(a.lZero), endTs, nowSec),
  };
}

