/**
 * Fair value extraction from TxLINE StablePrice odds messages.
 *
 * TxLINE already publishes a consensus price. We:
 *  1. read implied probabilities from `Pct` when present (3-dp strings),
 *     falling back to 1 / decimalOdds where Prices are decimal odds x1000
 *  2. strip the residual overround multiplicatively -> fair probabilities
 */
import { OddsUpdate } from "../txline/types";

export interface MarketQuote {
  fixtureId: number;
  ts: number;
  market: string;          // normalised: "1X2" | "OU" | other SuperOddsType
  line?: number;           // totals line, e.g. 2.5
  period: string;          // "Total", "H1", ...
  outcomes: string[];      // e.g. ["1","X","2"] or ["Over","Under"]
  decimalOdds: number[];   // consensus decimal odds
  impliedProbs: number[];  // raw implied (with margin)
  fairProbs: number[];     // de-margined
  overround: number;       // sum(implied) - 1
  inRunning: boolean;
  gameState?: string;
  bookmaker: string;
}

function normaliseMarket(superOddsType: string, priceNames: string[]): { market: string } {
  const t = (superOddsType || "").toLowerCase();
  const names = priceNames.map((n) => n.toLowerCase());
  if (names.length === 3 && (names.includes("x") || names.includes("draw"))) return { market: "1X2" };
  if (names.some((n) => n.startsWith("over")) && names.some((n) => n.startsWith("under"))) return { market: "OU" };
  if (t.includes("ml") || t.includes("result") || t.includes("1x2")) return { market: "1X2" };
  if (t.includes("total") || t.includes("ou")) return { market: "OU" };
  return { market: superOddsType || "UNKNOWN" };
}

export function parseOddsUpdate(msg: OddsUpdate): MarketQuote | null {
  const names = msg.PriceNames ?? [];
  const prices = msg.Prices ?? [];
  if (names.length < 2 || prices.length !== names.length) return null;

  // Prices are integers; treat as decimal odds x1000 (e.g. 2450 -> 2.45).
  const decimalOdds = prices.map((p) => (p > 100 ? p / 1000 : p));
  if (decimalOdds.some((o) => !(o > 1.001) || !isFinite(o))) return null;

  // Prefer published Pct implied probabilities when they parse cleanly.
  let implied: number[] | null = null;
  if (msg.Pct && msg.Pct.length === names.length && msg.Pct.every((s) => s !== "NA")) {
    const parsed = msg.Pct.map((s) => Number(s));
    if (parsed.every((v) => isFinite(v) && v > 0 && v < 1.05)) implied = parsed;
  }
  if (!implied) implied = decimalOdds.map((o) => 1 / o);

  const total = implied.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return null;
  const fair = implied.map((p) => p / total);

  const { market } = normaliseMarket(msg.SuperOddsType, names);
  const line = msg.MarketParameters ? Number(msg.MarketParameters) : undefined;

  return {
    fixtureId: msg.FixtureId,
    ts: msg.Ts,
    market,
    line: isFinite(line as number) ? line : undefined,
    period: msg.MarketPeriod || "Total",
    outcomes: names,
    decimalOdds,
    impliedProbs: implied,
    fairProbs: fair,
    overround: total - 1,
    inRunning: !!msg.InRunning,
    gameState: msg.GameState,
    bookmaker: msg.Bookmaker,
  };
}

/** Stable key identifying one market on one fixture. */
export function marketKey(q: MarketQuote): string {
  return `${q.fixtureId}:${q.market}:${q.period}:${q.line ?? ""}`;
}
