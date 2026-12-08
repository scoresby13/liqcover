# LiqCover: submission kit (Solana Perps & Prediction Markets hackathon)

## Key facts

| | |
|---|---|
| Hackathon | Perps and Prediction Markets, Solana Foundation, https://hackathons.solana.com/hackathons/perps-and-prediction-markets |
| Deadline | **Tue 8 Dec 2026, 4:00 PM ET** = 21:00 UTC = **Wed 9 Dec, 05:00 Shanghai time** |
| Aim to submit by | **Tue 8 Dec, 22:00 Shanghai** (same evening as the Reddit Teeter entry) |
| Prizes | $50,000 main track, 6 places ($9,900 / 9,000 / 8,500 / 8,000 / 7,500 / 7,100) + PREDICT “Spark” bounty ($1,000, best pm-AMM use, framed as an investment) |
| Judging | Through 15 Dec. Main panel includes Phoenix, World, Solflare. “Could this be a real product people use?”: real need, working demo, why Solana, execution |
| Rules we know | Individuals or teams, one entry per team, built during the hackathon (1 to 8 Dec) |
| Not confirmed | Country/KYC rules and the exact form fields. I could not open the hackathon page from here; check it when you register. |
| pm-AMM bounty asks for | A working app anyone can open on devnet (burner wallets ideal) + the repo. Video is a bonus. |

## What you need to do (in order)

1. **Register** on hackathons.solana.com (button on the hackathon page). Read the rules for country / KYC limits; tell Claude if anything blocks you.
2. **Put the code on GitHub** as a public repo named `liqcover`: unzip `solana-perps-liqcover.zip`, then in that folder
   `git init && git add . && git commit -m "LiqCover" && git branch -M main`, create an empty public repo on github.com, and `git remote add origin https://github.com/<you>/liqcover.git && git push -u origin main`.
   (Or ask Claude to do it once GitHub is connected.)
3. **Deploy the site** (pick one):
   - Vercel: “Add New → Project → Import” the GitHub repo. It detects Vite; keep the defaults. You get `https://liqcover-<x>.vercel.app`.
   - No build at all: drag the `dist/` folder onto https://app.netlify.com/drop.
4. **Create the live devnet cover markets** (needs your VPN, because Solana devnet and the faucet are blocked in mainland China). In the `keeper/` folder:
   ```
   npm install
   node keeper.cjs wallet
   node keeper.cjs seed --asset SOL --end 2026-12-22T00:00Z --down 5,10 --up 5,10 --liquidity 100
   node keeper.cjs status
   ```
   `wallet` prints a devnet address and asks the pm-AMM faucet for 1,000 mUSDC + 0.2 SOL. Each market costs about 0.05 SOL, so 0.2 SOL covers 4 markets. If you want more (BTC, ETH, more barriers), get extra devnet SOL from https://faucet.solana.com (paste the address) and run `seed` again with `--asset BTC` etc. If the faucet is dry, ask @mathis_btc on Telegram (the pm-AMM team) for devnet SOL.
   **Keep `keeper/builder-wallet.json`**: it is the only key that can resolve these markets.
5. **Check the site in Devnet mode**: it should show “Burner wallet (devnet)” with ~1,000 mUSDC and your markets in “Cover markets”. Buy a small cover once so there is real on-chain activity.
6. **Record a 2 to 3 minute video** (optional but helps): see the script below. For the resolve-and-claim part run
   `node keeper.cjs seed --asset SOL --minutes 10 --down 0.3` (a 10-minute market whose barrier is 0.3% below spot, so it will likely be touched), buy cover on it in the app, wait ~12 minutes, run `node keeper.cjs resolve`, then press **Claim** in “My covers”.
7. **Submit** with the text below, the repo URL, the site URL and the video link. Tick / mention the **PREDICT pm-AMM bounty** if the form has a bounty field.
8. **Keep the resolver running after the deadline** so judges see markets settle: `node keeper.cjs resolve --loop` (or run `node keeper.cjs resolve` once a day until 22 Dec).

## Paste text

**Project name:** LiqCover

**One-liner (short):** Liquidation insurance for Solana perps traders, built on prediction markets.

**Tagline (longer):** Paste your perp position, see your liquidation odds, and buy a pm-AMM prediction-market position that pays back your margin if you get liquidated.

**Description:**

Leveraged traders on Solana lose their whole margin when a fast wick hits their liquidation price. Stops slip, and nothing today pays out when you get liquidated.

LiqCover turns that protection into a prediction market. “SOL dips to $105 by Dec 20” is a YES/NO question. A long that gets liquidated at $103.20 has to trade through $105 first, so a YES share in that market pays 1 USDC every time that position is liquidated before the date.

How it works:
1. Enter a perp position (side, entry, leverage, size) or paste the exact liquidation price your venue shows.
2. LiqCover shows the liquidation price, the margin at risk, and the chance of liquidation two ways: a barrier-touch model at current realised volatility, and how often the same move happened in the last two weeks.
3. It finds open barrier markets that pay out no later than your liquidation and stay open for your whole protection window, and picks the closest barrier (the cheapest cover that still always pays).
4. It sizes the YES purchase so a touch pays back your margin, quotes it on the live pm-AMM curve (2% fee included), flags whether the market looks cheap or rich against the model, and buys it in one tap with a burner wallet. No extension, no setup.
5. A keeper seeds a ladder of barrier markets at model prices and settles them from 1-minute and hourly exchange candles. Winners claim 1 mUSDC per share.

Who is on the other side: LPs and traders who think wicks are overpriced. In effect they sell short-dated barrier options to leveraged traders and earn the premium plus pm-AMM LP fees.

**Why Solana / why pm-AMM:**
Each cover is an SPL token, so it can be sold before expiry, moved, or bundled with a perp order in the same transaction. Solana fees make a $5 policy worth buying. pm-AMM’s time-decaying liquidity (L·√(T−t)) fits expiring cover: LP losses to arbitrage stay even as the deadline nears, and liquidity flows back to LPs as the market approaches its end.

**Tech:**
React + Vite + TypeScript, `@pm-amm/sdk` on Solana devnet (program GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y, mock USDC), the pm-AMM burner wallet kit, a Node keeper (seed + resolve), Coinbase/OKX candles for resolution, CoinGecko/Coinbase for spot and volatility. 30 automated tests cover the liquidation maths, barrier probabilities, pm-AMM quoting and sizing, market naming, the in-browser demo venue end-to-end, on-chain account decoding and the resolver.

**What is honest about it:**
pm-AMM markets are resolved by their creator (there is no oracle yet), so the keeper’s rule is written into every market name and the keeper is open source. An on-chain Pyth / Switchboard resolver is the next step. Devnet only.

**What’s next:**
On-chain oracle resolution, one-click “open perp + buy cover” on Drift / Jupiter / Phoenix in one transaction, an LP vault that writes cover across the whole ladder, and mainnet USDC markets (same pm-AMM program id).

**Links:**
- Live app: <your Vercel/Netlify URL>
- Repo: <your GitHub URL>
- Video: <YouTube/Loom link, if you record one>

**Team:** solo (your name / handle).

## Video script (2 to 3 minutes)

1. (15s) “Perps traders get liquidated by wicks and lose everything. LiqCover lets you buy cover that pays when that happens.”
2. (45s) Cover tab: Long SOL 10x, $1,000. Point at the liquidation price, the margin at risk, the two probability numbers. Show the market list and the “cheap / fair / rich” verdict. Slide cover size to 100%.
3. (30s) Press **Buy cover**, open the Solscan link from the toast to show the real devnet transaction.
4. (30s) Cover markets tab: the ladder, prices vs fair. Explain the resolution rule in the market name.
5. (30s) The 10-minute market: terminal running `node keeper.cjs resolve`, then **Claim** in My covers, balance goes up.
6. (15s) Why Solana + pm-AMM, what’s next.

## Files

- `solana-perps-liqcover.zip`: everything below, without node_modules (includes a prebuilt `dist/`)
- `README.md`: how it works and how to run it
- `docs/screenshot-*.png`: screenshots from Demo mode (simulated prices, because this build machine has no market data access). Retake them from the live devnet site if you can.

## What was and was not tested

- Tested here: all maths, sizing, naming, the demo venue end-to-end (buy, resolve, claim), the production build, the app in headless Chrome, the resolver logic against mocked exchange data.
- **Not tested here**: anything that touches Solana devnet, the faucet or live price APIs. This build machine cannot reach them. Steps 4 and 5 above are the first real devnet run; if anything errors, paste the message to Claude.
