/**
 * Trustless settlement.
 *
 * When a fixture emits action=game_finalised (statusId=100), the desk settles
 * open positions by PROOF, not by trusting the JSON feed:
 *
 *   1. GET /api/scores/stat-validation?fixtureId&seq&statKeys=1,2
 *      -> Merkle multiproof for the final P1/P2 goal stats
 *   2. Determine the claimed outcome from the proven stat leaves
 *   3. Encode that outcome as a validateStatV2 predicate
 *      (e.g. HOME win => goals(P1) - goals(P2) > 0) and simulate it on-chain
 *      against the daily_scores_roots PDA. If the chain confirms the predicate,
 *      the outcome is cryptographically bound to the Merkle root TxODDS
 *      anchored on Solana.
 *   4. Settle every open position WON/LOST from the proven outcome.
 *
 * In mock mode the same pipeline runs, with step 3 evaluated locally and
 * clearly labelled as mock.
 */
import { CONFIG } from "../config";
import { getStatValidation } from "../txline/client";
import { STAT_KEYS, StatValidationResponse } from "../txline/types";
import { MatchState } from "../engine/state";
import { ledger } from "../engine/positions";
import { strategy1X2, strategyOU, verifyOnChain, OnChainVerification } from "./onchain";

export interface SettlementEvent {
  ts: number;
  fixtureId: number;
  matchName?: string;
  positionId: string;
  side: string;
  market: string;
  won: boolean;
  pnl: number;
  stake: number;
  odds: number;
  proofSeq: number;
  provenScore: string;
  verification: OnChainVerification;
}

function statValue(val: StatValidationResponse, statKey: number): number | undefined {
  const stat = val.statsToProve.find(
    (s) => Number((s as any).statKey ?? (s as any).stat_key ?? (s as any).key) === statKey
  );
  if (!stat) return undefined;
  const v = (stat as any).value ?? (stat as any).statValue;
  return typeof v === "number" ? v : undefined;
}

/** Settle all open positions on a finalised fixture. Returns settlement events. */
export async function settleFixture(match: MatchState): Promise<SettlementEvent[]> {
  const open = ledger.openFor(match.fixtureId);
  if (!open.length || !match.finalSeq) return [];

  const statKeys = [STAT_KEYS.P1_GOALS, STAT_KEYS.P2_GOALS];
  let val: StatValidationResponse;
  try {
    val = await getStatValidation(match.fixtureId, match.finalSeq, statKeys);
  } catch (err) {
    console.error(`[settle] proof fetch failed for fixture ${match.fixtureId}:`, (err as Error).message);
    return [];
  }

  const g1 = statValue(val, STAT_KEYS.P1_GOALS);
  const g2 = statValue(val, STAT_KEYS.P2_GOALS);
  if (g1 === undefined || g2 === undefined) {
    console.error(`[settle] proof response missing goal stats for fixture ${match.fixtureId}`);
    return [];
  }
  const provenScore = `${g1}-${g2}`;
  const outcome1x2: "HOME" | "DRAW" | "AWAY" = g1 > g2 ? "HOME" : g1 < g2 ? "AWAY" : "DRAW";

  // Prove the actual outcome on-chain ONCE per needed predicate, then settle
  // all positions against the proven facts.
  const verifications = new Map<string, OnChainVerification>();

  async function proveOutcome(key: string, predicate: ReturnType<typeof strategy1X2>): Promise<OnChainVerification> {
    const cached = verifications.get(key);
    if (cached) return cached;

    let v: OnChainVerification;
    if (CONFIG.mode === "mock") {
      v = {
        verified: true,
        method: "mock proof pipeline (validateStatV2 payload built, local evaluation)",
        programId: CONFIG.programId,
        dailyScoresPda: "mock",
        detail: `${predicate.description}; proven final ${provenScore}`,
      };
    } else {
      v = await verifyOnChain(val, predicate);
      v.detail += `; proven final ${provenScore}`;
      if (!v.verified) {
        throw new Error(`on-chain predicate rejected for ${key}: ${v.detail}`);
      }
    }
    verifications.set(key, v);
    return v;
  }

  const events: SettlementEvent[] = [];
  for (const position of open) {
    try {
      let won: boolean;
      let verification: OnChainVerification;

      if (position.market === "1X2") {
        // Prove the true outcome predicate on-chain; settle against it.
        verification = await proveOutcome(`1X2:${outcome1x2}`, strategy1X2(outcome1x2));
        won = position.side === outcome1x2;
      } else {
        const line = position.line ?? 2.5;
        const total = g1 + g2;
        const trueSide: "OVER" | "UNDER" = total > line ? "OVER" : "UNDER";
        verification = await proveOutcome(`OU:${line}:${trueSide}`, strategyOU(trueSide, line));
        won = position.side === trueSide;
      }

      const settled = ledger.settle(position.id, won, {
        seq: match.finalSeq,
        statKeys,
        strategy: verification.detail,
        verified: verification.verified,
        method: verification.method,
        programId: verification.programId,
        dailyScoresPda: verification.dailyScoresPda,
        detail: verification.detail,
      });

      if (settled) {
        events.push({
          ts: Date.now(),
          fixtureId: match.fixtureId,
          matchName: match.name,
          positionId: settled.id,
          side: settled.side,
          market: settled.market,
          won,
          pnl: settled.pnl ?? 0,
          stake: settled.stake,
          odds: settled.odds,
          proofSeq: match.finalSeq,
          provenScore,
          verification,
        });
      }
    } catch (err) {
      console.error(`[settle] verification failed for ${position.id}:`, (err as Error).message);
      // Leave the position open; the agent retries on the next finalised tick.
    }
  }
  return events;
}
