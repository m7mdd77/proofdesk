/**
 * In-play soccer pricing model.
 *
 * Pre-match: calibrate team scoring intensities (lambdaHome, lambdaAway) so the
 * independent-Poisson match grid reproduces the market's fair 1X2 probabilities.
 *
 * In-play: shrink intensities by remaining match time, condition on the current
 * score, and re-derive 1X2 / totals probabilities from the remaining-goals grid.
 */
const MAX_GOALS = 12;

function poissonPmf(lambda: number, k: number): number {
  let logP = -lambda + k * Math.log(lambda || 1e-12);
  for (let i = 2; i <= k; i++) logP -= Math.log(i);
  return Math.exp(logP);
}

export interface MatchProbs {
  home: number;
  draw: number;
  away: number;
  /** P(total goals > line) keyed by line string, e.g. "2.5" */
  over: Record<string, number>;
}

/** Compute outcome probabilities given remaining intensities and the current score. */
export function gridProbs(
  lambdaHomeRemaining: number,
  lambdaAwayRemaining: number,
  currentHome: number,
  currentAway: number,
  lines: number[] = [1.5, 2.5, 3.5]
): MatchProbs {
  let home = 0, draw = 0, away = 0;
  const over: Record<string, number> = {};
  for (const l of lines) over[l.toFixed(1)] = 0;

  for (let i = 0; i <= MAX_GOALS; i++) {
    const pi = poissonPmf(lambdaHomeRemaining, i);
    for (let j = 0; j <= MAX_GOALS; j++) {
      const pj = poissonPmf(lambdaAwayRemaining, j);
      const p = pi * pj;
      const h = currentHome + i;
      const a = currentAway + j;
      if (h > a) home += p;
      else if (h === a) draw += p;
      else away += p;
      const total = h + a;
      for (const l of lines) if (total > l) over[l.toFixed(1)] += p;
    }
  }
  const norm = home + draw + away;
  return {
    home: home / norm,
    draw: draw / norm,
    away: away / norm,
    over,
  };
}

/**
 * Fit (lambdaHome, lambdaAway) to pre-match fair 1X2 probabilities via a coarse
 * grid search refined once. Robust and fast enough for a live agent.
 */
export function calibrateLambdas(fairHome: number, fairDraw: number, fairAway: number): {
  lambdaHome: number;
  lambdaAway: number;
} {
  let best = { lambdaHome: 1.3, lambdaAway: 1.1, err: Infinity };
  const search = (loH: number, hiH: number, loA: number, hiA: number, step: number) => {
    for (let lh = loH; lh <= hiH; lh += step) {
      for (let la = loA; la <= hiA; la += step) {
        const p = gridProbs(lh, la, 0, 0, []);
        const err =
          (p.home - fairHome) ** 2 + (p.draw - fairDraw) ** 2 + (p.away - fairAway) ** 2;
        if (err < best.err) best = { lambdaHome: lh, lambdaAway: la, err };
      }
    }
  };
  search(0.2, 3.6, 0.2, 3.6, 0.1);
  search(
    Math.max(0.05, best.lambdaHome - 0.1), best.lambdaHome + 0.1,
    Math.max(0.05, best.lambdaAway - 0.1), best.lambdaAway + 0.1,
    0.02
  );
  return { lambdaHome: best.lambdaHome, lambdaAway: best.lambdaAway };
}

/**
 * Fraction of expected goals still to come, given phase + clock.
 * Includes a mild late-game intensity uplift (goals arrive faster late on).
 */
export function remainingFraction(phase: string, clockSeconds: number | undefined): number {
  const FULL = 90 * 60;
  let elapsed: number;
  switch (phase) {
    case "NS": return 1;
    case "H1": elapsed = Math.min(clockSeconds ?? 0, 45 * 60); break;
    case "HT": elapsed = 45 * 60; break;
    case "H2": elapsed = Math.min(clockSeconds ?? 45 * 60, FULL); break;
    default:   return 0; // finished / ET handled as settled for regulation markets
  }
  const remainingTime = Math.max(0, FULL - elapsed) / FULL;
  // Late-game uplift: scoring intensity rises ~20% across the match.
  const uplift = 1 + 0.2 * (1 - remainingTime);
  return Math.min(1, remainingTime * uplift);
}
