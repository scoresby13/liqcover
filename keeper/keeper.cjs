#!/usr/bin/env node
// LiqCover keeper: seeds barrier ("touch") markets on pm-AMM and resolves them.
//
//   node keeper.cjs wallet                      create/load ./builder-wallet.json and fund it from the faucet
//   node keeper.cjs seed  [--asset SOL] [--end 2026-12-20T00:00Z | --minutes 10]
//                         [--down 5,8,12,18] [--up 5,8,12] [--liquidity 100] [--dry-run]
//   node keeper.cjs status                      list LiqCover markets created by this wallet
//   node keeper.cjs resolve [--dry-run] [--loop]  settle ended markets from exchange candles
//   node keeper.cjs fund <address> [sol]        send devnet SOL from the builder wallet (e.g. to a burner)
//   node keeper.cjs tank [--secret]             create/show ./tank-wallet.json for the Vercel gas tank (--secret prints its key for GAS_TANK_SECRET)
//
// Resolution rule (also in every market's name): YES if the asset's USD price
// touched the barrier at any time between the market's start and end, judged on
// Coinbase {ASSET}-USD candle highs/lows (1-minute at the edges, hourly inside),
// with OKX {ASSET}-USDT as a fallback source.
//
// CommonJS on purpose: @anchor-lang/core is CJS (see the pm-AMM hackathon kit).
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL, SystemProgram, Transaction, sendAndConfirmTransaction } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");
const { i80f48ToNumber, priceFromReserves } = require("@pm-amm/sdk/math");
const L = require("./lib.cjs");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"); // devnet mUSDC
const WALLET_FILE = process.env.WALLET || path.join(__dirname, "builder-wallet.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- args ----------
const [cmd, ...rest] = process.argv.slice(2);
const args = {};
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith("--")) {
    const k = rest[i].slice(2);
    args[k] = rest[i + 1] && !rest[i + 1].startsWith("--") ? rest[++i] : true;
  }
}
const list = (s, d) => (s ? String(s).split(",").map(Number).filter((x) => x > 0) : d);

// ---------- wallet / client ----------
function loadWallet() {
  if (fs.existsSync(WALLET_FILE)) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  const kp = Keypair.generate();
  fs.writeFileSync(WALLET_FILE, JSON.stringify(Array.from(kp.secretKey)));
  console.log(`created ${WALLET_FILE} (devnet only, never reuse on mainnet)`);
  return kp;
}
function makeClient(kp) {
  const conn = new Connection(RPC, "confirmed");
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  return { conn, client: PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT) };
}
async function balances(conn, owner) {
  const sol = (await conn.getBalance(owner)) / LAMPORTS_PER_SOL;
  let usdc = 0;
  try {
    usdc = Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC_MINT, owner))).value.uiAmount);
  } catch {}
  return { sol, usdc };
}
async function faucet(conn, owner) {
  const res = await fetch(FAUCET, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: owner.toBase58() }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return `faucet ${res.status}: ${body.error || "refused"}`;
  await conn.confirmTransaction(body.signature, "confirmed");
  return `faucet sent ${body.amount} mUSDC${body.sol ? ` + ${body.sol} SOL` : ""}`;
}

// ---------- prices ----------
async function getJson(url) {
  const r = await fetch(url, { headers: { "user-agent": "liqcover-keeper" } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
/** Coinbase candles in [from, to], paged 300 at a time. */
async function coinbase(asset, gran, from, to) {
  const out = [];
  for (let s = from; s < to; s += gran * 300) {
    const e = Math.min(to, s + gran * 300);
    const rows = await getJson(`https://api.exchange.coinbase.com/products/${asset}-USD/candles?granularity=${gran}&start=${new Date(s * 1000).toISOString()}&end=${new Date(e * 1000).toISOString()}`);
    out.push(...L.fromCoinbase(rows, gran));
    await sleep(250);
  }
  const seen = new Set();
  return out.filter((k) => k.t >= from && k.t < to && !seen.has(k.t) && seen.add(k.t)).sort((a, b) => a.t - b.t);
}
/** OKX history candles (fallback). bar: "1m" | "1H". Rows: [tsMs, o, h, l, c, ...], newest first. */
async function okx(asset, bar, from, to) {
  const span = bar === "1m" ? 60 : 3600;
  const out = [];
  let after = (to + span) * 1000;
  for (let guard = 0; guard < 400; guard++) {
    const body = await getJson(`https://www.okx.com/api/v5/market/history-candles?instId=${asset}-USDT&bar=${bar}&limit=100&after=${after}`);
    const rows = body.data || [];
    if (!rows.length) break;
    for (const r of rows) out.push({ t: Number(r[0]) / 1000, o: +r[1], h: +r[2], l: +r[3], c: +r[4], span });
    after = Number(rows[rows.length - 1][0]);
    if (after / 1000 <= from) break;
    await sleep(150);
  }
  return out.filter((k) => k.t >= from && k.t < to).sort((a, b) => a.t - b.t);
}
async function candles(asset, gran, from, to) {
  try {
    const k = await coinbase(asset, gran, from, to);
    if (k.length) return { k, src: "Coinbase" };
  } catch (e) {
    console.warn(`  coinbase failed (${e.message}); trying OKX`);
  }
  return { k: await okx(asset, gran === 60 ? "1m" : "1H", from, to), src: "OKX" };
}
async function spotAndVol(asset) {
  const now = Math.floor(Date.now() / 1000);
  const { k, src } = await candles(asset, 3600, now - 12 * 86400, now);
  if (k.length < 48) throw new Error(`not enough ${asset} candles from ${src}`);
  return { spot: k[k.length - 1].c, sigma: L.realizedVol(k), src };
}

/** Did the price touch the barrier during [from, to]? 1m candles at the edges, hourly inside. */
async function wasTouched(asset, dir, barrier, from, to) {
  const H = 3600;
  const firstFull = Math.ceil(from / H) * H;
  const lastFull = Math.floor(to / H) * H;
  const parts = [];
  if (lastFull - firstFull >= H) {
    parts.push([60, from, firstFull], [H, firstFull, lastFull], [60, lastFull, to]);
  } else {
    parts.push([60, from, to]);
  }
  const used = new Set();
  for (const [g, a, b] of parts) {
    if (b <= a) continue;
    const { k, src } = await candles(asset, g, a, b);
    used.add(src);
    const expected = Math.floor((b - a) / g);
    if (k.length < expected * 0.9) throw new Error(`gap in ${src} data for ${asset} ${new Date(a * 1000).toISOString()}..: ${k.length}/${expected} candles`);
    if (L.touchedInWindow(k, barrier, dir, a, b)) return { touched: true, src: [...used].join("+") };
  }
  return { touched: false, src: [...used].join("+") };
}

// ---------- markets ----------
function view(publicKey, a) {
  const name = L.decodeName(a.name);
  const parsed = L.parseName(name);
  if (!parsed) return null;
  const endTs = a.endTs.toNumber();
  const lEff = i80f48ToNumber(a.lZero) * Math.sqrt(Math.max(endTs - Date.now() / 1000, 1));
  const price = lEff > 0 ? priceFromReserves(i80f48ToNumber(a.reserveYes), i80f48ToNumber(a.reserveNo), lEff) : NaN;
  return { key: publicKey, name, ...parsed, startTs: a.startTs.toNumber(), endTs, resolved: a.resolved, winningSide: a.winningSide, authority: a.authority, price };
}
async function myMarkets(client, owner) {
  const all = await client.fetchAllMarkets(443);
  return all.map(({ publicKey, account }) => view(publicKey, account)).filter((m) => m && m.authority.equals(owner));
}

// ---------- commands ----------
async function cmdWallet() {
  const kp = loadWallet();
  const { conn } = makeClient(kp);
  console.log(`builder wallet ${kp.publicKey.toBase58()}`);
  let b = await balances(conn, kp.publicKey);
  if (b.usdc < 200 || b.sol < 0.1) console.log(await faucet(conn, kp.publicKey));
  b = await balances(conn, kp.publicKey);
  console.log(`balance ${b.sol.toFixed(3)} SOL · ${b.usdc} mUSDC`);
  if (b.sol < 0.1) console.log(`Need more devnet SOL for market rent (~0.05 each): https://faucet.solana.com  (paste ${kp.publicKey.toBase58()})`);
}

async function cmdSeed() {
  const asset = (args.asset || "SOL").toUpperCase();
  const now = Math.floor(Date.now() / 1000);
  let endTs;
  if (args.minutes) endTs = now + Math.max(5, Number(args.minutes)) * 60 + 30;
  else endTs = Math.floor(Date.parse(args.end || new Date((now + 14 * 86400) * 1000).toISOString().slice(0, 13) + ":00Z") / 1000);
  endTs = Math.floor(endTs / 60) * 60;
  if (endTs - now < 300) throw new Error("markets must last at least 5 minutes");
  const liquidity = Number(args.liquidity || 100);
  const { spot, sigma, src } = await spotAndVol(asset);
  console.log(`${asset} spot ${spot} (${src}), realised vol ${(sigma * 100).toFixed(0)}%/yr, markets end ${new Date(endTs * 1000).toISOString()}`);
  const down = L.ladder(spot, "down", list(args.down, args.minutes ? [] : [5, 8, 12, 18]).map((p) => p / 100));
  const up = L.ladder(spot, "up", list(args.up, args.minutes ? [] : [5, 8, 12]).map((p) => p / 100));
  const plan = [...down.map((b) => ["down", b]), ...up.map((b) => ["up", b])];
  if (!plan.length) throw new Error("nothing to seed: pass --down and/or --up percentages");

  const kp = loadWallet();
  const { conn, client } = makeClient(kp);
  const b = await balances(conn, kp.publicKey);
  console.log(`builder ${kp.publicKey.toBase58()} · ${b.sol.toFixed(3)} SOL · ${b.usdc} mUSDC`);
  for (const [dir, barrier] of plan) {
    const fair = L.touchProbability(spot, barrier, sigma, endTs - now);
    const bps = Math.min(9900, Math.max(100, Math.round(fair * 10000)));
    const name = L.encodeName(asset, dir, barrier, endTs);
    console.log(`- ${name}  open at ${(bps / 100).toFixed(2)}%  liquidity ${liquidity} mUSDC`);
    if (args["dry-run"]) continue;
    const res = await client.send.createMarket({ name, durationSecs: endTs - Math.floor(Date.now() / 1000), initialPriceBps: bps, depositUsdc: liquidity });
    console.log(`  market #${res.marketId} ${res.marketPda}  tx ${res.signature}`);
    await sleep(1500);
  }
}

async function cmdStatus() {
  const kp = loadWallet();
  const { client } = makeClient(kp);
  const ms = await myMarkets(client, kp.publicKey);
  const now = Date.now() / 1000;
  for (const m of ms.sort((a, b) => a.endTs - b.endTs)) {
    const st = m.resolved ? (m.winningSide === 1 ? "RESOLVED YES" : "RESOLVED NO") : m.endTs < now ? "ENDED, needs resolve" : `open, YES ${(m.price * 100).toFixed(1)}%`;
    console.log(`${m.key.toBase58()}  ${m.name}  [${st}]`);
  }
  if (!ms.length) console.log("no LiqCover markets from this wallet yet");
}

async function cmdResolve() {
  const kp = loadWallet();
  const { client } = makeClient(kp);
  do {
    const now = Math.floor(Date.now() / 1000);
    const due = (await myMarkets(client, kp.publicKey)).filter((m) => !m.resolved && m.endTs + 120 < now);
    if (!due.length) console.log(`${new Date().toISOString()} nothing to resolve`);
    for (const m of due) {
      try {
        const r = await wasTouched(m.asset, m.dir, m.barrier, m.startTs, m.endTs);
        const side = r.touched ? "yes" : "no";
        console.log(`${m.name} -> ${side.toUpperCase()} (${r.src})`);
        if (!args["dry-run"]) console.log(`  tx ${await client.send.resolveMarket(m.key, side)}`);
      } catch (e) {
        console.error(`  skip ${m.name}: ${e.message}`);
      }
    }
    if (args.loop) await sleep(60_000);
  } while (args.loop);
}

async function cmdFund() {
  const to = new PublicKey(rest[0]);
  const sol = Number(rest[1] || 1);
  if (!(sol > 0 && sol <= 5)) throw new Error("amount must be between 0 and 5 devnet SOL");
  const kp = loadWallet();
  const { conn } = makeClient(kp);
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: to, lamports: Math.round(sol * LAMPORTS_PER_SOL) }));
  const sig = await sendAndConfirmTransaction(conn, tx, [kp], { commitment: "confirmed" });
  console.log(`sent ${sol} devnet SOL to ${to.toBase58()}  tx ${sig}`);
  console.log(`${to.toBase58()} now has ${(await conn.getBalance(to)) / LAMPORTS_PER_SOL} SOL`);
}

async function cmdTank() {
  const file = path.join(__dirname, "tank-wallet.json");
  let kp;
  if (fs.existsSync(file)) kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
  else {
    kp = Keypair.generate();
    fs.writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)));
    console.log(`created ${file} (devnet only)`);
  }
  const conn = new Connection(RPC, "confirmed");
  console.log(`gas tank ${kp.publicKey.toBase58()} · ${(await conn.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL} SOL`);
  console.log(`refill: node keeper.cjs fund ${kp.publicKey.toBase58()} 2`);
  if (args.secret) {
    const bs58 = require("bs58");
    console.log(`GAS_TANK_SECRET=${(bs58.default || bs58).encode(kp.secretKey)}`);
  }
}

const cmds = { wallet: cmdWallet, seed: cmdSeed, status: cmdStatus, resolve: cmdResolve, fund: cmdFund, tank: cmdTank };
if (require.main === module) {
  if (!cmds[cmd]) {
    console.log(fs.readFileSync(__filename, "utf8").split("\n").slice(1, 11).join("\n").replace(/^\/\/ ?/gm, ""));
    process.exit(cmd ? 1 : 0);
  }
  cmds[cmd]().catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  });
}
module.exports = { wasTouched, spotAndVol };
