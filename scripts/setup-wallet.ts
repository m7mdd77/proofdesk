/**
 * Create a devnet wallet for ProofDesk and fund it with an airdrop.
 * Usage: npm run setup-wallet
 */
import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import * as fs from "fs";
import * as path from "path";

const RPC = process.env.ANCHOR_PROVIDER_URL || "https://api.devnet.solana.com";
const OUT = process.env.ANCHOR_WALLET || "./keys/wallet.json";

async function main() {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });

  let keypair: Keypair;
  if (fs.existsSync(OUT)) {
    keypair = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(OUT, "utf8"))));
    console.log("Existing wallet:", keypair.publicKey.toBase58());
  } else {
    keypair = Keypair.generate();
    fs.writeFileSync(OUT, JSON.stringify(Array.from(keypair.secretKey)));
    console.log("New wallet created:", keypair.publicKey.toBase58());
    console.log("Saved to", OUT, "- keep this file private.");
  }

  const connection = new Connection(RPC, "confirmed");
  const balance = await connection.getBalance(keypair.publicKey);
  console.log("Balance:", balance / LAMPORTS_PER_SOL, "SOL");

  if (balance < 0.5 * LAMPORTS_PER_SOL) {
    console.log("Requesting devnet airdrop (1 SOL)...");
    try {
      const sig = await connection.requestAirdrop(keypair.publicKey, LAMPORTS_PER_SOL);
      await connection.confirmTransaction(sig, "confirmed");
      console.log("Airdrop confirmed:", sig);
    } catch (err) {
      console.error("Airdrop failed (devnet faucets rate-limit).");
      console.error("Fund manually: https://faucet.solana.com ->", keypair.publicKey.toBase58());
    }
  }
  console.log("\nNext: MODE=devnet npm run agent");
}

main().catch((e) => { console.error(e); process.exit(1); });
