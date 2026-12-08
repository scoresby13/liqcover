## The problem
Leveraged traders on Solana lose their whole margin when a fast wick hits their liquidation price. Stop-losses slip in fast moves, and nothing on-chain pays out when you get liquidated.

## The idea
LiqCover turns liquidation protection into a prediction market. "SOL dips to $105 by Dec 20" is a YES/NO question. A long that gets liquidated at $103.20 has to trade through $105 first, so a YES share in that market pays 1 USDC every time that position is liquidated before the date.

## How it works
1. **Enter your perp position** (side, entry, leverage, size), or paste the exact liquidation price your venue shows.
2. **See your risk:** liquidation price, margin at risk, and the chance of liquidation two ways: a barrier-touch model at current realised volatility, and how often the same move happened in the last two weeks.
3. **Find cover:** LiqCover lists open barrier markets that pay out no later than your liquidation and stay open for your whole protection window, closest barrier first (the cheapest cover that still always pays).
4. **Buy in one tap:** it sizes the YES purchase so a touch pays back your margin, quotes it on the live pm-AMM curve (2% fee included), flags whether the market looks cheap or rich against the model, and buys it with a burner wallet. No extension, no setup.
5. **Settle and claim:** a keeper seeds a ladder of barrier markets at model prices and settles them from 1-minute and hourly exchange candles. Winners claim 1 mUSDC per share.

## Who sells the cover
LPs and traders who think wicks are overpriced. In effect they sell short-dated barrier options to leveraged traders and earn the premium plus pm-AMM LP fees.

## Why Solana and pm-AMM
- Each cover is an SPL token: it can be sold before expiry, moved, or bundled with a perp order in the same transaction.
- Solana fees make a $5 policy worth buying.
- pm-AMM's time-decaying liquidity (L·√(T−t)) fits expiring cover: LP losses to arbitrage stay even as the deadline nears, and liquidity flows back to LPs as the market ends.

## Tech
React + Vite + TypeScript, `@pm-amm/sdk` on Solana devnet with mock USDC, the pm-AMM burner wallet kit, and a Node keeper (seed + resolve) using Coinbase/OKX candles. 30 automated tests cover the liquidation maths, barrier probabilities, pm-AMM quoting and sizing, market naming, the in-browser demo end-to-end, on-chain account decoding and the resolver. A Demo mode runs the real pm-AMM curve in the browser if devnet is unreachable.

## Limits
pm-AMM markets are resolved by their creator (no oracle yet), so the resolution rule is written into every market name and the keeper is open source. Devnet only.

## Next
On-chain Pyth/Switchboard resolution, one-click "open perp + buy cover" on Drift, Jupiter or Phoenix in a single transaction, an LP vault that writes cover across the whole ladder, and mainnet USDC markets (same pm-AMM program id).
