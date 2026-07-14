/**
 * Solana integration:
 *  - free-tier on-chain subscription (subscribe instruction, no TxL needed)
 *  - trustless outcome verification with validateStatV2 (.view() simulation)
 *
 * The proof payload mapping follows the official devnet examples
 * (github.com/txodds/tx-on-chain, Apache-2.0).
 */
import * as anchor from "@coral-xyz/anchor";
import BN from "bn.js";
import * as fs from "fs";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram, ComputeBudgetProgram } from "@solana/web3.js";
import { CONFIG } from "../config";
import { ProofNodeApi, StatValidationResponse } from "../txline/types";
import TxoracleJson from "../../idl/txoracle.json";
import type { Txoracle } from "../../types/txoracle";

function loadKeypair(): Keypair {
  const secret = Uint8Array.from(JSON.parse(fs.readFileSync(CONFIG.walletPath, "utf8")));
  return Keypair.fromSecretKey(secret);
}

function getProgram(keypair: Keypair) {
  const connection = new Connection(CONFIG.rpcUrl, "confirmed");
  const wallet = new anchor.Wallet(keypair);
  const provider = new anchor.AnchorProvider(connection, wallet, { commitment: "confirmed" });
  anchor.setProvider(provider);
  const program = new anchor.Program<Txoracle>(TxoracleJson as unknown as Txoracle, provider);
  return { connection, program, provider };
}

/** Subscribe to the free World Cup tier on-chain. Returns the tx signature. */
export async function subscribeOnChain(): Promise<{ txSig: string; keypair: Keypair }> {
  const keypair = loadKeypair();
  const { connection, program } = getProgram(keypair);
  const tokenMint = new PublicKey(CONFIG.tokenMint);

  const userTokenAccountAddress = getAssociatedTokenAddressSync(
    tokenMint, keypair.publicKey, false, TOKEN_2022_PROGRAM_ID
  );

  const info = await connection.getAccountInfo(userTokenAccountAddress);
  if (!info) {
    console.log("[chain] Creating user Token-2022 associated account...");
    const tx = new anchor.web3.Transaction().add(
      createAssociatedTokenAccountInstruction(
        keypair.publicKey, userTokenAccountAddress, keypair.publicKey,
        tokenMint, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID
      )
    );
    await anchor.web3.sendAndConfirmTransaction(connection, tx, [keypair], { commitment: "confirmed" });
    await new Promise((r) => setTimeout(r, 3000));
  }
  const userTokenAccount = await getAccount(connection, userTokenAccountAddress, "confirmed", TOKEN_2022_PROGRAM_ID);

  const [pricingMatrixPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("pricing_matrix")], program.programId
  );
  const [tokenTreasuryPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("token_treasury_v2")], program.programId
  );
  const tokenTreasuryVault = getAssociatedTokenAddressSync(
    tokenMint, tokenTreasuryPda, true, TOKEN_2022_PROGRAM_ID
  );

  console.log(`[chain] Subscribing: service level ${CONFIG.serviceLevelId}, ${CONFIG.durationWeeks} weeks`);
  const tx = await (program.methods as any)
    .subscribe(CONFIG.serviceLevelId, CONFIG.durationWeeks)
    .accounts({
      user: keypair.publicKey,
      pricingMatrix: pricingMatrixPda,
      tokenMint,
      userTokenAccount: userTokenAccount.address,
      tokenTreasuryVault,
      tokenTreasuryPda,
      tokenProgram: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .transaction();

  const latest = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = latest.blockhash;
  tx.feePayer = keypair.publicKey;
  tx.sign(keypair);
  const txSig = await connection.sendRawTransaction(tx.serialize());
  await connection.confirmTransaction(
    { signature: txSig, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight },
    "confirmed"
  );
  console.log("[chain] Subscription confirmed:", txSig);
  return { txSig, keypair };
}

function toBytes32(value: number[] | string): number[] {
  if (Array.isArray(value)) {
    if (value.length !== 32) throw new Error(`Expected 32 bytes, got ${value.length}`);
    return value;
  }
  const buf = value.startsWith("0x")
    ? Buffer.from(value.slice(2), "hex")
    : Buffer.from(value, "base64");
  if (buf.length !== 32) throw new Error(`Expected 32 bytes, got ${buf.length}`);
  return Array.from(buf);
}

function mapProof(nodes: ProofNodeApi[]): Array<{ hash: number[]; isRightSibling: boolean }> {
  return nodes.map((n) => ({ hash: toBytes32(n.hash as never), isRightSibling: n.isRightSibling }));
}

export interface StrategyPredicate {
  /** Anchor NDimensionalStrategy for validateStatV2 */
  strategy: unknown;
  description: string;
}

/** 1X2 outcome strategies over statKeys [1,2] = [P1 goals, P2 goals]. */
export function strategy1X2(side: "HOME" | "DRAW" | "AWAY"): StrategyPredicate {
  const cmp = side === "HOME" ? { greaterThan: {} } : side === "AWAY" ? { lessThan: {} } : { equalTo: {} };
  return {
    strategy: {
      geometricTargets: [],
      distancePredicate: null,
      discretePredicates: [
        { binary: { indexA: 0, indexB: 1, op: { subtract: {} }, predicate: { threshold: 0, comparison: cmp } } },
      ],
    },
    description: `goals(P1) - goals(P2) ${side === "HOME" ? "> 0" : side === "AWAY" ? "< 0" : "== 0"}`,
  };
}

/** Over/Under strategies over statKeys [1,2] via sum threshold. */
export function strategyOU(side: "OVER" | "UNDER", line: number): StrategyPredicate {
  const t = Math.floor(line); // e.g. 2.5 -> over means sum > 2 (>= 3), under means sum < 3 (<= 2)
  const cmp = side === "OVER" ? { greaterThan: {} } : { lessThan: {} };
  const threshold = side === "OVER" ? t : t + 1;
  return {
    strategy: {
      geometricTargets: [],
      distancePredicate: null,
      discretePredicates: [
        { binary: { indexA: 0, indexB: 1, op: { add: {} }, predicate: { threshold, comparison: cmp } } },
      ],
    },
    description: `goals(P1) + goals(P2) ${side === "OVER" ? ">" : "<"} ${threshold}`,
  };
}

export interface OnChainVerification {
  verified: boolean;
  method: string;
  programId: string;
  dailyScoresPda: string;
  detail: string;
}

/**
 * Simulate validateStatV2 on-chain (read-only .view()) for a proof payload +
 * strategy. Devnet/mainnet only; mock mode never calls this.
 */
export async function verifyOnChain(
  val: StatValidationResponse,
  predicate: StrategyPredicate
): Promise<OnChainVerification> {
  const keypair = loadKeypair();
  const { program } = getProgram(keypair);

  const targetTs = val.summary.updateStats.minTimestamp;
  const epochDay = Math.floor(targetTs / (24 * 60 * 60 * 1000));
  const [dailyScoresPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("daily_scores_roots"), new BN(epochDay).toArrayLike(Buffer, "le", 2)],
    program.programId
  );

  const payload = {
    ts: new BN(targetTs),
    fixtureSummary: {
      fixtureId: new BN(val.summary.fixtureId),
      updateStats: {
        updateCount: val.summary.updateStats.updateCount,
        minTimestamp: new BN(val.summary.updateStats.minTimestamp),
        maxTimestamp: new BN(val.summary.updateStats.maxTimestamp),
      },
      eventsSubTreeRoot: toBytes32(val.summary.eventStatsSubTreeRoot as never),
    },
    fixtureProof: mapProof(val.subTreeProof),
    mainTreeProof: mapProof(val.mainTreeProof),
    eventStatRoot: toBytes32(val.eventStatRoot as never),
    stats: val.statsToProve.map((statObj, i) => ({
      stat: statObj,
      statProof: mapProof(val.statProofs[i]),
    })),
  };

  const computeBudgetIx = ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 });

  const isValid: boolean = await (program.methods as any)
    .validateStatV2(payload, predicate.strategy)
    .accounts({ dailyScoresMerkleRoots: dailyScoresPda })
    .preInstructions([computeBudgetIx])
    .view();

  return {
    verified: !!isValid,
    method: "validateStatV2 (on-chain view simulation)",
    programId: program.programId.toBase58(),
    dailyScoresPda: dailyScoresPda.toBase58(),
    detail: `${predicate.description} against daily_scores_roots[${epochDay}]`,
  };
}
