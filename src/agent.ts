/**
 * ProofDesk agent entrypoint.
 *
 * Pipeline:
 *   TxLINE /odds/stream  --> parse -> fair value -> in-play model -> signals -> positions
 *   TxLINE /scores/stream --> match state -> (on game_finalised) -> Merkle proof
 *                             -> validateStatV2 on Solana -> trustless settlement
 *
 * The dashboard server broadcasts every event over WebSocket.
 */
import { CONFIG, describeConfig } from "./config";
import { ensureCredentials } from "./txline/auth";
import { getFixtures, getOddsSnapshot } from "./txline/client";
import { openStream } from "./txline/sse";
import { OddsUpdate, ScoreUpdate, Fixture } from "./txline/types";
import { parseOddsUpdate } from "./engine/fairvalue";
import { onQuote, Signal } from "./engine/strategy";
import { applyScoreUpdate, allMatches, labelMatch } from "./engine/state";
import { settleFixture } from "./settlement/settle";
import { startServer, broadcast } from "./server";

const settling = new Set<number>();
const settledFixtures = new Set<number>();

/** Debounced on-demand fixture label refresh for fixtures first seen on a stream. */
let labelRefreshTimer: NodeJS.Timeout | null = null;
function requestLabelRefresh() {
  if (labelRefreshTimer) return;
  labelRefreshTimer = setTimeout(() => {
    labelRefreshTimer = null;
    refreshFixtureLabels().catch(() => undefined);
  }, 3_000);
}

async function handleScoreUpdate(raw: unknown) {
  const updates = Array.isArray(raw) ? raw : [raw];
  for (const u of updates) {
    const state = applyScoreUpdate(u as ScoreUpdate);
    if (!state) continue;
    if (!state.name) requestLabelRefresh();
    broadcast({ type: "match", match: state });

    if (state.finalised && !settledFixtures.has(state.fixtureId) && !settling.has(state.fixtureId)) {
      settling.add(state.fixtureId);
      try {
        const events = await settleFixture(state);
        for (const ev of events) broadcast({ type: "settlement", settlement: ev });
        if (events.length) {
          settledFixtures.add(state.fixtureId);
          console.log(
            `[settle] fixture ${state.fixtureId}: ${events.length} positions settled by proof (${events.map((e) => `${e.side}:${e.won ? "WON" : "LOST"}`).join(", ")})`
          );
        }
      } finally {
        settling.delete(state.fixtureId);
      }
    }
  }
}

function handleOddsUpdate(raw: unknown) {
  const updates = Array.isArray(raw) ? raw : [raw];
  for (const u of updates) {
    const quote = parseOddsUpdate(u as OddsUpdate);
    if (!quote) continue;
    broadcast({ type: "quote", quote });
    const signals: Signal[] = onQuote(quote);
    for (const s of signals) {
      broadcast({ type: "signal", signal: s });
      const tag = s.kind === "VALUE" ? "TRADE" : s.kind;
      console.log(`[${tag}] ${s.matchName ?? s.fixtureId} ${s.market} ${s.side ?? ""} :: ${s.detail}`);
    }
  }
}

async function refreshFixtureLabels(): Promise<Fixture[]> {
  const fixtures: Fixture[] = await getFixtures();
  for (const f of fixtures) {
    if (f.Participant1 && f.Participant2) {
      const home = f.Participant1IsHome ? f.Participant1 : f.Participant2;
      const away = f.Participant1IsHome ? f.Participant2 : f.Participant1;
      labelMatch(f.FixtureId, home, away);
    }
  }
  return fixtures;
}

async function bootstrapFixtures() {
  try {
    const fixtures = await refreshFixtureLabels();
    console.log(`[agent] loaded ${fixtures.length} fixtures`);

    // Prime odds state from snapshots for live fixtures.
    for (const f of fixtures.slice(0, 20)) {
      try {
        const odds = await getOddsSnapshot(f.FixtureId);
        odds.forEach((o) => handleOddsUpdate(o));
      } catch {
        /* snapshot may 404 pre-coverage; streams will fill in */
      }
    }
  } catch (err) {
    console.warn("[agent] fixtures bootstrap failed (continuing on streams):", (err as Error).message);
  }
}

async function main() {
  console.log(`ProofDesk starting :: ${describeConfig()}`);
  await ensureCredentials();
  console.log("[agent] TxLINE credentials ready");

  startServer();
  await bootstrapFixtures();

  openStream("odds", handleOddsUpdate, (s) => {
    console.log(`[odds-stream] ${s}`);
    broadcast({ type: "stream", stream: "odds", status: s });
  });
  openStream("scores", handleScoreUpdate, (s) => {
    console.log(`[scores-stream] ${s}`);
    broadcast({ type: "stream", stream: "scores", status: s });
  });

  // Keep team names fresh as new fixtures appear on the feed.
  setInterval(() => refreshFixtureLabels().catch(() => undefined), 45_000);

  // Periodic settlement retry for fixtures finalised while proofs lagged.
  setInterval(async () => {
    for (const m of allMatches()) {
      if (m.finalised && !settledFixtures.has(m.fixtureId) && !settling.has(m.fixtureId)) {
        await handleScoreUpdate({ ...m, action: "game_finalised", seq: m.finalSeq, ts: Date.now(), fixtureId: m.fixtureId } as never);
      }
    }
  }, 30_000);

  console.log(`[agent] dashboard: http://localhost:${CONFIG.serverPort}`);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
