/**
 * Spot price and recent hourly candles for SOL / BTC / ETH.
 * Tries CoinGecko, then Coinbase Exchange (both keyless, CORS-enabled), and
 * falls back to a labelled simulated path so the app still works offline.
 */
import type { Candle } from "../core/barrier";
import type { Asset } from "../core/cover";
import { simulatedCandles } from "./simulated";

export interface PriceData {
  asset: Asset;
  spot: number;
  candles: Candle[];
  source: string;
  live: boolean;
}

const CG_ID: Record<Asset, string> = { SOL: "solana", BTC: "bitcoin", ETH: "ethereum" };

async function getJson(url: string, ms = 6000): Promise<unknown> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

/** CoinGecko market_chart for 2..90 days returns hourly points. */
export function candlesFromCoinGecko(body: unknown): Candle[] {
  const prices = (body as { prices?: [number, number][] }).prices ?? [];
  return prices.map(([ms, p]) => ({ t: Math.floor(ms / 1000), o: p, h: p, l: p, c: p }));
}

/** Coinbase candles: [time, low, high, open, close, volume], newest first. */
export function candlesFromCoinbase(body: unknown): Candle[] {
  return (body as number[][])
    .map(([t, l, h, o, c]) => ({ t, o, h, l, c }))
    .sort((a, b) => a.t - b.t);
}

export async function loadPrices(asset: Asset): Promise<PriceData> {
  try {
    const body = await getJson(`https://api.coingecko.com/api/v3/coins/${CG_ID[asset]}/market_chart?vs_currency=usd&days=14`);
    const candles = candlesFromCoinGecko(body);
    if (candles.length > 48) return { asset, spot: candles[candles.length - 1].c, candles, source: "CoinGecko (hourly, 14d)", live: true };
  } catch {
    /* try the next source */
  }
  try {
    const body = await getJson(`https://api.exchange.coinbase.com/products/${asset}-USD/candles?granularity=3600`);
    const candles = candlesFromCoinbase(body);
    if (candles.length > 48) return { asset, spot: candles[candles.length - 1].c, candles, source: "Coinbase (hourly, 12d)", live: true };
  } catch {
    /* fall through to the offline path */
  }
  const candles = simulatedCandles(asset);
  return { asset, spot: candles[candles.length - 1].c, candles, source: "Simulated path (offline: no price API reachable)", live: false };
}
