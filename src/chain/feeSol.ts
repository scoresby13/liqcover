/**
 * Fee SOL for burner wallets. The pm-AMM faucet sends mUSDC, but its SOL drip
 * can run dry, and a wallet with 0 SOL cannot send anything ("This account may
 * not be used to pay transaction fees"). We try a public devnet airdrop; if
 * that is rate-limited, the user is pointed at faucet.solana.com, or the
 * project owner can send SOL with `node keeper.cjs fund <address> 0.05`.
 */
import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";

/** Below this the wallet cannot reliably open token accounts for a new market. */
export const MIN_SOL = 0.006;

export async function airdropFeeSol(connection: Connection, owner: PublicKey): Promise<string> {
  const sig = await connection.requestAirdrop(owner, Math.round(0.05 * LAMPORTS_PER_SOL));
  await connection.confirmTransaction(sig, "confirmed");
  return sig;
}
