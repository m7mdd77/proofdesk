/** Virtual position ledger with fractional-Kelly sizing and JSONL persistence. */
import * as fs from "fs";
import * as path from "path";
import { CONFIG } from "../config";

export type Outcome1X2 = "HOME" | "DRAW" | "AWAY";
export type OutcomeOU = "OVER" | "UNDER";

export interface Position {
  id: string;
  fixtureId: number;
  matchName?: string;
  market: "1X2" | "OU";
  line?: number;
  side: Outcome1X2 | OutcomeOU;
  stake: number;
  odds: number;           // decimal odds taken
  modelProb: number;      // our probability at entry
  marketProb: number;     // market implied at entry
  edge: number;
  openedTs: number;
  gameStateAtEntry: string;
  status: "OPEN" | "WON" | "LOST" | "VOID";
  settledTs?: number;
  payout?: number;
  pnl?: number;
  proof?: {
    seq: number;
    statKeys: number[];
    strategy: string;        // human-readable predicate
    verified: boolean;
    method: string;          // "validateStatV2 (devnet view simulation)" | "mock"
    programId?: string;
    dailyScoresPda?: string;
    detail?: string;
  };
}

export interface LedgerSummary {
  bankroll: number;
  startingBankroll: number;
  openStake: number;
  realisedPnl: number;
  openPositions: number;
  settled: number;
  won: number;
  lost: number;
}

const LEDGER_FILE = path.join(CONFIG.dataDir, "positions.jsonl");

class Ledger {
  positions: Position[] = [];
  startingBankroll = CONFIG.bankroll;
  bankroll = CONFIG.bankroll;

  constructor() {
    this.load();
  }

  private load() {
    try {
      const lines = fs.readFileSync(LEDGER_FILE, "utf8").split("\n").filter(Boolean);
      for (const line of lines) {
        const p = JSON.parse(line) as Position;
        this.positions.push(p);
      }
      this.recomputeBankroll();
    } catch {
      /* fresh ledger */
    }
  }

  private appendLine(p: Position) {
    fs.mkdirSync(CONFIG.dataDir, { recursive: true });
    fs.appendFileSync(LEDGER_FILE, JSON.stringify(p) + "\n");
  }

  private rewrite() {
    fs.mkdirSync(CONFIG.dataDir, { recursive: true });
    fs.writeFileSync(LEDGER_FILE, this.positions.map((p) => JSON.stringify(p)).join("\n") + "\n");
  }

  private recomputeBankroll() {
    let b = this.startingBankroll;
    for (const p of this.positions) {
      if (p.status === "OPEN") b -= p.stake;
      else if (p.pnl !== undefined) b += p.pnl;
    }
    this.bankroll = b;
  }

  /** Fractional Kelly stake, capped. */
  sizeStake(modelProb: number, odds: number): number {
    const b = odds - 1;
    const kelly = (modelProb * b - (1 - modelProb)) / b;
    if (kelly <= 0) return 0;
    const stake = this.bankroll * Math.min(kelly * CONFIG.kellyFraction, CONFIG.maxStakePct);
    return Math.max(0, Math.floor(stake * 100) / 100);
  }

  hasOpen(fixtureId: number, market: string, line: number | undefined, side: string): boolean {
    return this.positions.some(
      (p) => p.status === "OPEN" && p.fixtureId === fixtureId && p.market === market &&
        (p.line ?? null) === (line ?? null) && p.side === side
    );
  }

  open(p: Omit<Position, "id" | "status">): Position | null {
    if (p.stake <= 0 || p.stake > this.bankroll) return null;
    const pos: Position = { ...p, id: `P${Date.now()}-${Math.floor(Math.random() * 1e5)}`, status: "OPEN" };
    this.positions.push(pos);
    this.bankroll -= pos.stake;
    this.appendLine(pos);
    return pos;
  }

  settle(id: string, won: boolean, proof: Position["proof"]): Position | undefined {
    const p = this.positions.find((x) => x.id === id);
    if (!p || p.status !== "OPEN") return p;
    p.status = won ? "WON" : "LOST";
    p.settledTs = Date.now();
    p.payout = won ? p.stake * p.odds : 0;
    p.pnl = (p.payout ?? 0) - p.stake;
    p.proof = proof;
    this.bankroll += p.payout ?? 0;
    this.rewrite();
    return p;
  }

  openFor(fixtureId: number): Position[] {
    return this.positions.filter((p) => p.status === "OPEN" && p.fixtureId === fixtureId);
  }

  summary(): LedgerSummary {
    const settled = this.positions.filter((p) => p.status === "WON" || p.status === "LOST");
    return {
      bankroll: Math.round(this.bankroll * 100) / 100,
      startingBankroll: this.startingBankroll,
      openStake: this.positions.filter((p) => p.status === "OPEN").reduce((a, p) => a + p.stake, 0),
      realisedPnl: Math.round(settled.reduce((a, p) => a + (p.pnl ?? 0), 0) * 100) / 100,
      openPositions: this.positions.filter((p) => p.status === "OPEN").length,
      settled: settled.length,
      won: settled.filter((p) => p.status === "WON").length,
      lost: settled.filter((p) => p.status === "LOST").length,
    };
  }
}

export const ledger = new Ledger();
