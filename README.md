# LiqCover

**Liquidation cover for Solana perps traders, priced and traded on pm-AMM prediction markets.**

You are long SOL at 10x. Your venue says you get liquidated at $103.20. LiqCover finds the
prediction market *“SOL dips to $105.00 by Dec 20”*, sizes a YES position so that a touch pays
back the margin you would lose, quotes it on the live pm-AMM curve, and buys it in one tap.
If SOL wicks through your liquidation price, the market resolves YES and you claim 1 mUSDC per
share. If it never gets there, you paid a small premium, like insurance.

Built for the **Solana Perps & Prediction Markets hackathon** (Dec 2026) on
[pm-AMM](https://github.com/sparkfun-labs/pm-amm) (`@pm-amm/sdk`), Solana devnet.

## What is in here

| Path | What |
|---|---|
| `src/core/perps.ts` | Liquidation price for isolated linear perps (long/short, maintenance margin), margin at risk |
| `src/core/barrier.ts` | Barrier-touch probability (reflection principle), realised vol, historical touch rate |
| `src/core/amm.ts` | pm-AMM quoting on top of `@pm-amm/sdk/math`: fee-aware buys, “USDC needed for N shares”, slippage |
| `src/core/cover.ts` | Market naming (`[LC] SOL dips to $118.50 by Dec 20 00:00 UTC`), finding markets that pay before liquidation, sizing the cover |
| `src/chain/` | Devnet venue: burner wallet (pm-AMM kit), market listing, swap, claim, create |
| `src/sim/demoVenue.ts` | Demo venue: the same pm-AMM curve in the browser, no wallet or network needed |
| `keeper/` | Node keeper: seeds a ladder of cover markets at model prices and resolves them from exchange candles |
| `test/`, `keeper/test.cjs` | 29 tests (math, sizing, naming, demo end-to-end, on-chain account mapping, resolver) |

## Run it

Needs Node 18+.

```bash
npm install
npm run dev        # http://localhost:5173  (Devnet mode by default, Demo with ?mode=demo)
npm test           # app tests
npm run build      # static site in dist/
```

**Devnet mode**: on first load the app creates a burner wallet in your browser and the pm-AMM
faucet funds it with 1,000 mUSDC + a little SOL. It lists every open `[LC]` market on devnet.
If devnet is unreachable it switches to Demo mode and says so.

**Demo mode**: 30 simulated cover markets (SOL, BTC, ETH; 3- and 10-day ladders) on the real
pm-AMM curve. You can buy cover, then use “touch” / “expire” on the Markets tab to settle a
market by hand and try claiming.

Prices come from CoinGecko (hourly, 14 days), then Coinbase. With neither reachable the app uses
a clearly labelled simulated price path.

## Keeper (market maker + resolver)

```bash
cd keeper && npm install
node keeper.cjs wallet                                   # builder wallet + faucet (needs ~0.05 SOL per market)
node keeper.cjs seed --asset SOL --end 2026-12-22T00:00Z --down 5,10 --up 5,10 --liquidity 100
node keeper.cjs seed --asset SOL --minutes 10 --down 0.3 # a 10-minute market to show a full cycle
node keeper.cjs status
node keeper.cjs resolve --loop                           # settles ended markets every minute
npm test
```

Each market opens at the barrier-touch model price for the asset's realised volatility, so cover is
fairly priced from the first trade and the crowd moves it from there.

**Resolution rule**: YES if the asset's USD price touched the barrier at any time between the
market's start and end, judged on Coinbase candle highs/lows (1-minute candles for the partial hours
at each edge, hourly candles in between), with OKX as a fallback source. A market with a data gap is
skipped, not guessed.

## Design notes

- **Why a touch market covers a liquidation**: a long liquidated at P_liq must trade through every
  price above P_liq first, so “dips to B” with B ≥ P_liq always pays when the position is liquidated
  (as long as the market is still open). LiqCover only offers markets that satisfy that and that stay
  open for the whole protection window, closest barrier first (cheapest cover that still always pays).
- **Sizing**: YES pays 1 mUSDC on a touch, so the payout target in mUSDC is the number of shares.
  LiqCover bisects the pm-AMM curve for the smallest USDC input that buys that many shares after the
  2% swap fee, then sends the swap with 3% slippage room.
- **Fair value**: driftless GBM barrier-touch probability, `2·Φ(−|ln(B/S)| / (σ√T))`, at 14-day realised
  vol, shown next to the market price (“cheap / fair / rich”) and next to how often the same move
  happened in the last two weeks.
- **Liquidation price**: isolated linear perp, `E(1−1/L)/(1−mmr)` for longs and `E(1+1/L)/(1+mmr)` for
  shorts. Venues differ (fees, tiers), so the trader can paste the exact number their venue shows.

## Limits

- pm-AMM markets are resolved by their creator; there is no on-chain oracle yet. The keeper is open
  source and its rule is in every market name. An on-chain Pyth / Switchboard resolver is the next step.
- Devnet only. mUSDC has no value. Burner wallet keys live in `localStorage`.
- Not financial advice.

## Credits

pm-AMM program, SDK and burner wallet kit by the pm-AMM team (MIT). Paradigm pm-AMM paper by
Moallemi & Robinson (2024).

MIT licence.
