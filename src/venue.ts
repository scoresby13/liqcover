import type { Asset, CoverMarket, Dir } from "./core/cover";

export interface Balances {
  sol: number;
  usdc: number;
}

/** What the UI needs from a market venue: the in-browser demo or pm-AMM on devnet. */
export interface Venue {
  kind: "demo" | "devnet";
  address: string | null;
  explorer(sigOrAddr: string, isTx: boolean): string | null;
  balances(): Promise<Balances>;
  listMarkets(): Promise<CoverMarket[]>;
  /** YES shares held per market key (human units). */
  holdings(markets: CoverMarket[]): Promise<Record<string, number>>;
  buyCover(m: CoverMarket, usdcInRaw: number, minOutRaw: number): Promise<string>;
  claim(m: CoverMarket): Promise<string>;
  canCreate(b: Balances): boolean;
  /** On-chain activity for the traction board (devnet only). */
  stats?(markets: CoverMarket[]): Promise<Traction>;
  createMarket(asset: Asset, dir: Dir, barrier: number, endTs: number, initialPriceBps: number, depositUsdc: number): Promise<string>;
}

export interface Traction {
  markets: number;
  trades: number; // transactions on LiqCover markets after creation
  holders: number; // token accounts holding YES or NO
  poolValue: number; // mUSDC
}
