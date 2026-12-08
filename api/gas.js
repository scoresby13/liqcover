// Vercel serverless function: gives a visitor's devnet burner wallet a little
// SOL for fees and token-account rent (the pm-AMM faucet's SOL drip can run dry).
// The gas tank key lives only in the GAS_TANK_SECRET environment variable on
// Vercel, never in the repo. Devnet only: it refuses to run on any other cluster.
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import bs58 from "bs58";

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const DRIP = 0.02 * LAMPORTS_PER_SOL; // ~6 first trades
const ONLY_BELOW = 0.006 * LAMPORTS_PER_SOL;

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const secret = process.env.GAS_TANK_SECRET;
  if (!secret) return res.status(503).json({ error: "gas tank not configured" });

  let owner;
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    owner = new PublicKey(body.wallet);
  } catch {
    return res.status(400).json({ error: "send {\"wallet\": \"<devnet address>\"}" });
  }
  try {
    const conn = new Connection(process.env.RPC_URL || "https://api.devnet.solana.com", "confirmed");
    if ((await conn.getGenesisHash()) !== DEVNET_GENESIS) return res.status(503).json({ error: "not devnet" });
    const bal = await conn.getBalance(owner);
    if (bal >= ONLY_BELOW) return res.status(200).json({ ok: true, skipped: true, sol: bal / LAMPORTS_PER_SOL });
    const tank = Keypair.fromSecretKey(bs58.decode(secret.trim()));
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: tank.publicKey, toPubkey: owner, lamports: DRIP }));
    const signature = await sendAndConfirmTransaction(conn, tx, [tank], { commitment: "confirmed" });
    return res.status(200).json({ ok: true, signature, sol: DRIP / LAMPORTS_PER_SOL });
  } catch (e) {
    return res.status(502).json({ error: String(e && e.message ? e.message : e).slice(0, 200) });
  }
}
