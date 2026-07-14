/**
 * Strategy engine: value detection against the in-play model + sharp-move flags.
 *
 * For every fresh consensus quote we:
 *   1. keep pre-match fair 1X2 to calibrate the Poisson intensities
 *   2. in-play, price 1X2 and totals from the remaining-goals grid
 *   3. compare model probability vs market implied; when edge >= MIN_EDGE,
 *      open a fractional-Kelly position
 *   4. flag sharp consensus moves (fast implied-probability jumps)
 */
import { CONFIG } from "../config";
import { MarketQuote, marketKey } from "./fairvalue";
import { calibrateLambdas, gridProbs, remainingFraction, MatchProbs } from "./poisson";
import { MatchState, getMatch } from "./state";
import { ledger, Position } from "./positions";

export interface Signal {
  ts: number;
  fixtureId: number;
  matchName?: string;
  kind: "VALUE" | "SHARP_MOVE" | "INFO";
  market: string;
  side?: string;
  detail: string;
  edge?: number;
  modelProb?: number;
  marketProb?: number;
  odds?: number;
  position?: Position;
}

interface FixtureModel {
  lambdaHome: number;
  lambdaAway: number;
  calibratedFrom: string;
}

const models = new Map<number, FixtureModel>();
const lastQuotes = new Map<string, MarketQuote>();
const quoteHistory = new Map<string, Array<{ ts: number; probs: number[] }>>();

export function latestQuotes(): MarketQuote[] {
  return [...lastQuotes.values()].sort((a, b) => b.ts - a.ts);
}

export function modelFor(fixtureId: number): FixtureModel | undefined {
  return models.get(fixtureId);
}

export function currentModelProbs(fixtureId: number): MatchProbs | null {
  const model = models.get(fixtureId);
  const match = getMatch(fixtureId);
  if (!model || !match) return null;
  const frac = remainingFraction(match.phase, match.clockSeconds);
  return gridProbs(
    model.lambdaHome * frac,
    model.lambdaAway * frac,
    match.goalsHome,
    match.goalsAway
  );
}

function ensureModel(q: MarketQuote, match?: MatchState): FixtureModel | undefined {
  let model = models.get(q.fixtureId);
  const preMatch = !q.inRunning && (!match || match.phase === "NS");
  if (q.market === "1X2" && q.period === "Total" && q.fairProbs.length === 3 && (preMatch || !model)) {
    // (Re)calibrate from the newest pre-match or first-seen consensus 1X2.
    const [h, d, a] = q.fairProbs;
    const { lambdaHome, lambdaAway } = calibrateLambdas(h, d, a);
    model = { lambdaHome, lambdaAway, calibratedFrom: `1X2 fair ${h.toFixed(3)}/${d.toFixed(3)}/${a.toFixed(3)}` };
    models.set(q.fixtureId, model);
  }
  return model;
}

function detectSharpMove(q: MarketQuote): Signal | null {
  const key = marketKey(q);
  const hist = quoteHistory.get(key) ?? [];
  hist.push({ ts: q.ts, probs: q.impliedProbs });
  const cutoff = q.ts - CONFIG.sharpMoveWindowMs;
  while (hist.length && hist[0].ts < cutoff) hist.shift();
  quoteHistory.set(key, hist);
  if (hist.length < 2) return null;

  const first = hist[0];
  let maxShift = 0, shiftIdx = -1;
  for (let i = 0; i < q.impliedProbs.length; i++) {
    const shift = q.impliedProbs[i] - (first.probs[i] ?? q.impliedProbs[i]);
    if (Math.abs(shift) > Math.abs(maxShift)) { maxShift = shift; shiftIdx = i; }
  }
  if (Math.abs(maxShift) >= CONFIG.sharpMoveThreshold) {
    quoteHistory.set(key, [{ ts: q.ts, probs: q.impliedProbs }]); // reset window
    return {
      ts: q.ts, fixtureId: q.fixtureId, kind: "SHARP_MOVE", market: q.market,
      side: q.outcomes[shiftIdx],
      detail: `Consensus moved ${(maxShift * 100).toFixed(1)}pp on ${q.outcomes[shiftIdx]} within ${(CONFIG.sharpMoveWindowMs / 1000).toFixed(0)}s`,
      edge: maxShift,
    };
  }
  return null;
}

const SIDE_MAP_1X2 = ["HOME", "DRAW", "AWAY"] as const;

/** Process one parsed consensus quote. Returns generated signals (may open positions). */
export function onQuote(q: MarketQuote): Signal[] {
  const signals: Signal[] = [];
  lastQuotes.set(marketKey(q), q);
  const match = getMatch(q.fixtureId);
  const model = ensureModel(q, match);

  const sharp = detectSharpMove(q);
  if (sharp) {
    sharp.matchName = match?.name;
    signals.push(sharp);
  }

  if (!model || !match || match.finalised) return signals;
  if (!["NS", "H1", "HT", "H2"].includes(match.phase)) return signals;

  const frac = remainingFraction(match.phase, match.clockSeconds);
  const probs = gridProbs(
    model.lambdaHome * frac, model.lambdaAway * frac,
    match.goalsHome, match.goalsAway
  );

  const candidates: Array<{ side: string; modelProb: number; idx: number }> = [];
  if (q.market === "1X2" && q.outcomes.length === 3) {
    candidates.push(
      { side: "HOME", modelProb: probs.home, idx: 0 },
      { side: "DRAW", modelProb: probs.draw, idx: 1 },
      { side: "AWAY", modelProb: probs.away, idx: 2 }
    );
  } else if (q.market === "OU" && q.line !== undefined && q.outcomes.length === 2) {
    const over = probs.over[q.line.toFixed(1)];
    if (over !== undefined) {
      const overIdx = q.outcomes.findIndex((o) => o.toLowerCase().startsWith("over"));
      const underIdx = overIdx === 0 ? 1 : 0;
      candidates.push(
        { side: "OVER", modelProb: over, idx: overIdx },
        { side: "UNDER", modelProb: 1 - over, idx: underIdx }
      );
    }
  }

  for (const c of candidates) {
    const marketProb = q.impliedProbs[c.idx];
    const odds = q.decimalOdds[c.idx];
    const edge = c.modelProb - marketProb;
    if (edge < CONFIG.minEdge) continue;
    if (odds < CONFIG.minOdds || odds > CONFIG.maxOdds) continue;
    if (ledger.hasOpen(q.fixtureId, q.market, q.line, c.side)) continue;

    const stake = ledger.sizeStake(c.modelProb, odds);
    if (stake < 1) continue;

    const pos = ledger.open({
      fixtureId: q.fixtureId,
      matchName: match.name,
      market: q.market as "1X2" | "OU",
      line: q.line,
      side: c.side as never,
      stake,
      odds,
      modelProb: c.modelProb,
      marketProb,
      edge,
      openedTs: q.ts,
      gameStateAtEntry: `${match.phase} ${match.goalsHome}-${match.goalsAway}`,
    });
    if (pos) {
      signals.push({
        ts: q.ts, fixtureId: q.fixtureId, matchName: match.name, kind: "VALUE",
        market: q.market, side: c.side,
        detail: `Model ${(c.modelProb * 100).toFixed(1)}% vs market ${(marketProb * 100).toFixed(1)}% -> staked ${stake.toFixed(2)} @ ${odds.toFixed(2)}`,
        edge, modelProb: c.modelProb, marketProb, odds, position: pos,
      });
    }
  }
  return signals;
}
