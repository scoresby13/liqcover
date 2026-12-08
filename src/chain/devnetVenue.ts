/**
 * pm-AMM on Solana devnet, signing with a browser burner wallet (devnet only).
 */
import { Connection, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { PmAmmClient } from "@pm-amm/sdk";
import type { Venue, Balances, Traction } from "../venue";
import { poolValue } from "@pm-amm/sdk/math";
import { CoverMarket, Asset, Dir, encodeName } from "../core/cover";
import { toCoverMarket, RawMarket } from "./mapMarket";
import { airdropFeeSol, gasTank, MIN_SOL } from "./feeSol";
import { DEVNET, createBurnerClient, ensureFunded, getBalances, loadOrCreateBurner, exportBurner } from "./burner";

export const STORAGE_KEY = "liqcover-burner";
const MARKET_SIZE = 443; // current Market account layout

export class DevnetVenue implements Venue {
  kind = "devnet" as const;
  address: string;
  client: PmAmmClient;
  connection: Connection;
  private owner: PublicKey;

  constructor(rpc = DEVNET.rpc) {
    this.connection = new Connection(rpc, "confirmed");
    const kp = loadOrCreateBurner(STORAGE_KEY);
    this.owner = kp.publicKey;
    this.address = kp.publicKey.toBase58();
    this.client = createBurnerClient(this.connection, kp);
  }

  /** Ask the pm-AMM faucet for mUSDC + fee SOL if low. Returns a readable note. */
  async fund(): Promise<string | null> {
    const { fund } = await ensureFunded(this.connection, this.owner);
    const notes: string[] = [];
    if (fund) notes.push(fund.funded ? `Faucet sent ${fund.usdc} mUSDC${fund.sol ? ` + ${fund.sol} SOL` : ""}` : `Faucet: ${fund.reason}`);
    try {
      const gas = await this.ensureFeeSol();
      if (gas) notes.push(gas);
    } catch (e) {
      notes.push((e as Error).message);
    }
    return notes.length ? notes.join(" · ") : null;
  }

  /**
   * Make sure the burner has SOL for fees and token-account rent: the pm-AMM
   * faucet runs first (in fund), then the site's gas tank, then a public airdrop.
   */
  async ensureFeeSol(): Promise<string | null> {
    const b = await getBalances(this.connection, this.owner);
    if (b.sol >= MIN_SOL) return null;
    try {
      await gasTank(this.owner);
      return "Sent devnet SOL for fees";
    } catch {
      /* no gas tank on this host: try the public airdrop */
    }
    try {
      await airdropFeeSol(this.connection, this.owner);
      return "Devnet airdrop sent SOL for fees";
    } catch {
      throw new Error(
        `This wallet has no devnet SOL for fees and the public airdrop is busy. Paste ${this.address} at faucet.solana.com (Devnet), then retry.`,
      );
    }
  }

  exportKey() {
    return exportBurner(STORAGE_KEY);
  }

  explorer(id: string, isTx: boolean) {
    return `https://solscan.io/${isTx ? "tx" : "account"}/${id}?cluster=devnet`;
  }

  balances(): Promise<Balances> {
    return getBalances(this.connection, this.owner);
  }

  async listMarkets() {
    const now = Math.floor(Date.now() / 1000);
    const all = await this.client.fetchAllMarkets(MARKET_SIZE);
    return all
      .map(({ publicKey, account }) => toCoverMarket(publicKey.toBase58(), account as unknown as RawMarket, now))
      .filter((m): m is CoverMarket => m !== null);
  }

  async holdings(markets: CoverMarket[]) {
    const atas = markets.map((m) => getAssociatedTokenAddressSync(this.client.yesMint(new PublicKey(m.key)), this.owner));
    const out: Record<string, number> = {};
    for (let i = 0; i < atas.length; i += 100) {
      const infos = await this.connection.getMultipleParsedAccounts(atas.slice(i, i + 100));
      infos.value.forEach((info, j) => {
        const data = info?.data as { parsed?: { info?: { tokenAmount?: { uiAmount?: number } } } } | undefined;
        const amt = data?.parsed?.info?.tokenAmount?.uiAmount ?? 0;
        if (amt > 0) out[markets[i + j].key] = amt;
      });
    }
    return out;
  }

  async buyCover(m: CoverMarket, usdcInRaw: number, minOutRaw: number) {
    await this.ensureFeeSol();
    return this.client.send.swap(new PublicKey(m.key), "usdcToYes", Math.floor(usdcInRaw), Math.floor(minOutRaw));
  }

  async claim(m: CoverMarket) {
    await this.ensureFeeSol();
    return this.client.send.claimWinnings(new PublicKey(m.key));
  }

  /** Creating a market costs ~0.05 devnet SOL in rent; a burner only gets 0.02. */
  canCreate(b: Balances) {
    return b.sol >= 0.06;
  }

  async createMarket(asset: Asset, dir: Dir, barrier: number, endTs: number, initialPriceBps: number, depositUsdc: number) {
    const now = Math.floor(Date.now() / 1000);
    const res = await this.client.send.createMarket({
      name: encodeName(asset, dir, barrier, endTs),
      durationSecs: Math.max(300, endTs - now),
      initialPriceBps: Math.min(9900, Math.max(100, Math.round(initialPriceBps))),
      depositUsdc,
    });
    return res.signature;
  }
}
