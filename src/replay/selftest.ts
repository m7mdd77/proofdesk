/** Unit self-test for the pricing engine and payload parsing (no network). */
import { parseOddsUpdate } from "../engine/fairvalue";
import { calibrateLambdas, gridProbs, remainingFraction } from "../engine/poisson";
import { applyScoreUpdate, getMatch } from "../engine/state";

let failures = 0;
function check(name: string, cond: boolean, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`);
  if (!cond) failures++;
}

// 1. Odds parsing: decimal odds x1000 + Pct strings.
const quote = parseOddsUpdate({
  FixtureId: 1, MessageId: "m1", Ts: Date.now(), Bookmaker: "StablePrice", BookmakerId: 1,
  SuperOddsType: "1x2", InRunning: false, PriceNames: ["1", "X", "2"],
  Prices: [2450, 3300, 2900], Pct: ["0.420", "0.315", "0.355"],
});
check("parse 1X2 quote", !!quote && quote.market === "1X2");
check("decimal odds scaled", !!quote && Math.abs(quote.decimalOdds[0] - 2.45) < 1e-9);
check("fair probs sum to 1", !!quote && Math.abs(quote.fairProbs.reduce((a, b) => a + b) - 1) < 1e-9);
check("overround positive", !!quote && quote.overround > 0.05, `overround=${quote?.overround.toFixed(3)}`);

// 2. Poisson calibration round trip.
const target = { h: 0.50, d: 0.27, a: 0.23 };
const { lambdaHome, lambdaAway } = calibrateLambdas(target.h, target.d, target.a);
const back = gridProbs(lambdaHome, lambdaAway, 0, 0, []);
check("calibration fits home prob", Math.abs(back.home - target.h) < 0.02, `got ${back.home.toFixed(3)}`);
check("calibration fits draw prob", Math.abs(back.draw - target.d) < 0.02, `got ${back.draw.toFixed(3)}`);

// 3. Conditioning on score: leading team's win prob must rise.
const pre = gridProbs(lambdaHome, lambdaAway, 0, 0, []);
const led = gridProbs(lambdaHome * 0.5, lambdaAway * 0.5, 1, 0, []);
check("goal raises leader win prob", led.home > pre.home, `${pre.home.toFixed(3)} -> ${led.home.toFixed(3)}`);

// 4. Remaining fraction sanity.
check("NS remaining = 1", remainingFraction("NS", 0) === 1);
check("H2 85' remaining small", remainingFraction("H2", 85 * 60) < 0.15);
check("finished remaining = 0", remainingFraction("F", 90 * 60) === 0);

// 5. Score state machine + finalisation detection.
applyScoreUpdate({
  fixtureId: 42, action: "goal", ts: 1, seq: 5, statusSoccerId: 2, type: "Soccer",
  scoreSoccer: { Participant1: { Total: { Goals: 1 } }, Participant2: { Total: { Goals: 0 } } },
} as never);
applyScoreUpdate({ fixtureId: 42, action: "game_finalised", ts: 2, seq: 9, statusId: 100, period: 100 } as never);
const m = getMatch(42)!;
check("state tracks goals", m.goalsHome === 1 && m.goalsAway === 0);
check("finalisation captured with seq", m.finalised && m.finalSeq === 9);

// 6. Stale/out-of-order updates ignored.
const stale = applyScoreUpdate({ fixtureId: 42, action: "goal", ts: 0, seq: 3 } as never);
check("stale seq rejected", stale === null);

console.log(failures === 0 ? "\nAll self-tests passed." : `\n${failures} self-test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
