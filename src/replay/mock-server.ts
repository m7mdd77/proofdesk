/**
 * Mock TxLINE feed for demos and offline development.
 *
 * Emulates the exact TxLINE API surface ProofDesk uses (same routes, same
 * payload shapes, same SSE framing) and replays accelerated World Cup matches
 * on a loop: kickoff -> in-play odds drift + goals -> game_finalised ->
 * stat-validation Merkle-proof payloads.
 *
 * ~60x speed: a 90-minute match completes in ~90 seconds.
 * Run: npm run mock-feed   (listens on :4010)
 */
import express from "express";
import * as crypto from "crypto";

const PORT = Number(process.env.MOCK_PORT || 4010);
const SPEED = Number(process.env.MOCK_SPEED || 60);

interface SimTeam { name: string; lambda: number }
interface SimMatch {
  fixtureId: number;
  home: SimTeam;
  away: SimTeam;
  startWall: number;       // wall-clock ms when the sim kicked off
  goalsHome: number;
  goalsAway: number;
  cornersHome: number;
  cornersAway: number;
  seq: number;
  finalised: boolean;
  finalSeq?: number;
  scoreEvents: Array<{ minute: number; side: "home" | "away" }>;
  records: any[];          // emitted score records (for snapshot/validation)
  /** market bias injected so the consensus is sometimes wrong = tradable edge */
  bias: { home: number; draw: number; away: number; over: number };
}

const TEAM_POOL: Array<[string, number, string, number]> = [
  ["Brazil", 1.9, "Germany", 1.4],
  ["Argentina", 1.7, "France", 1.6],
  ["Spain", 1.8, "England", 1.3],
  ["Portugal", 1.6, "Netherlands", 1.4],
  ["Italy", 1.3, "Uruguay", 1.2],
  ["Japan", 1.2, "Mexico", 1.1],
];

let nextFixtureId = 18200001;
const matches = new Map<number, SimMatch>();
const oddsClients = new Set<express.Response>();
const scoresClients = new Set<express.Response>();
let eventId = 1;

function rand(n = 1) { return Math.random() * n; }
function choice<T>(arr: T[]): T { return arr[Math.floor(rand(arr.length))]; }

function newMatch(): SimMatch {
  const [h, lh, a, la] = choice(TEAM_POOL);
  // Pre-plan goal times from Poisson intensities.
  const scoreEvents: Array<{ minute: number; side: "home" | "away" }> = [];
  for (let min = 1; min <= 90; min++) {
    if (rand() < lh / 90) scoreEvents.push({ minute: min, side: "home" });
    if (rand() < la / 90) scoreEvents.push({ minute: min, side: "away" });
  }
  const m: SimMatch = {
    fixtureId: nextFixtureId++,
    home: { name: h, lambda: lh },
    away: { name: a, lambda: la },
    startWall: Date.now(),
    goalsHome: 0, goalsAway: 0, cornersHome: 0, cornersAway: 0,
    seq: 0, finalised: false, scoreEvents, records: [],
    bias: {
      home: (rand() - 0.5) * 0.12,
      draw: (rand() - 0.5) * 0.06,
      away: (rand() - 0.5) * 0.12,
      over: (rand() - 0.5) * 0.10,
    },
  };
  matches.set(m.fixtureId, m);
  console.log(`[mock] kickoff  ${m.home.name} vs ${m.away.name}  (fixture ${m.fixtureId})`);
  return m;
}

function simMinute(m: SimMatch): number {
  return Math.min(90, ((Date.now() - m.startWall) / 1000 / 60) * SPEED);
}

function phaseOf(minute: number, finalised: boolean): { status: number; phase: string } {
  if (finalised) return { status: 100, phase: "FINALISED" };
  if (minute <= 0) return { status: 1, phase: "NS" };
  if (minute < 45) return { status: 2, phase: "H1" };
  if (minute < 47) return { status: 3, phase: "HT" };
  if (minute < 90) return { status: 4, phase: "H2" };
  return { status: 5, phase: "F" };
}

/* ------------------------- model used by the mock ------------------------- */

function poissonPmf(lambda: number, k: number): number {
  let logP = -lambda + k * Math.log(lambda || 1e-12);
  for (let i = 2; i <= k; i++) logP -= Math.log(i);
  return Math.exp(logP);
}

function trueProbs(m: SimMatch) {
  const minute = simMinute(m);
  const frac = Math.max(0, (90 - minute) / 90);
  const lh = m.home.lambda * frac, la = m.away.lambda * frac;
  let home = 0, draw = 0, away = 0, over25 = 0;
  for (let i = 0; i <= 10; i++) {
    for (let j = 0; j <= 10; j++) {
      const p = poissonPmf(lh, i) * poissonPmf(la, j);
      const gh = m.goalsHome + i, ga = m.goalsAway + j;
      if (gh > ga) home += p; else if (gh === ga) draw += p; else away += p;
      if (gh + ga > 2.5) over25 += p;
    }
  }
  const n = home + draw + away;
  return { home: home / n, draw: draw / n, away: away / n, over25: over25 / n };
}

/* ------------------------------ SSE plumbing ------------------------------ */

function sseSend(clients: Set<express.Response>, data: unknown) {
  const frame = `id: ${eventId++}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(frame);
}

function oddsMessage(m: SimMatch, market: "1X2" | "OU"): any {
  const p = trueProbs(m);
  const minute = simMinute(m);
  const { phase } = phaseOf(minute, m.finalised);
  const margin = 1.06; // 6% overround
  const noise = () => (rand() - 0.5) * 0.02;

  if (market === "1X2") {
    // Consensus = truth + persistent bias (mispricing) + noise, re-normalised.
    let ph = Math.max(0.01, p.home + m.bias.home + noise());
    let pd = Math.max(0.01, p.draw + m.bias.draw + noise());
    let pa = Math.max(0.01, p.away + m.bias.away + noise());
    const s = ph + pd + pa; ph /= s; pd /= s; pa /= s;
    const implied = [ph, pd, pa].map((x) => x * margin);
    const odds = implied.map((x) => Math.max(1010, Math.round(1000 / x)));
    return {
      FixtureId: m.fixtureId,
      MessageId: crypto.randomUUID(),
      Ts: Date.now(),
      Bookmaker: "StablePrice", BookmakerId: 1,
      SuperOddsType: "1x2", InRunning: minute > 0, GameState: phase,
      MarketParameters: "", MarketPeriod: "Total",
      PriceNames: ["1", "X", "2"],
      Prices: odds,
      Pct: implied.map((x) => Math.min(0.999, x).toFixed(3)),
    };
  }

  let po = Math.min(0.98, Math.max(0.02, p.over25 + m.bias.over + noise()));
  const implied = [po * margin, (1 - po) * margin];
  const odds = implied.map((x) => Math.max(1010, Math.round(1000 / x)));
  return {
    FixtureId: m.fixtureId,
    MessageId: crypto.randomUUID(),
    Ts: Date.now(),
    Bookmaker: "StablePrice", BookmakerId: 1,
    SuperOddsType: "totals", InRunning: minute > 0, GameState: phase,
    MarketParameters: "2.5", MarketPeriod: "Total",
    PriceNames: ["Over", "Under"],
    Prices: odds,
    Pct: implied.map((x) => Math.min(0.999, x).toFixed(3)),
  };
}

function scoreRecord(m: SimMatch, action: string): any {
  const minute = simMinute(m);
  const { status, phase } = phaseOf(minute, m.finalised);
  m.seq += 1;
  const rec = {
    fixtureId: m.fixtureId,
    gameState: phase,
    startTime: m.startWall,
    competitionId: 72,
    participant1IsHome: true,
    action,
    id: m.seq,
    ts: Date.now(),
    seq: m.seq,
    statusId: m.finalised ? 100 : status,
    statusSoccerId: status,
    period: m.finalised ? 100 : undefined,
    type: "Soccer",
    confirmed: true,
    clock: { running: !m.finalised && status !== 3, seconds: Math.floor(minute * 60) },
    scoreSoccer: {
      Participant1: { Total: { Goals: m.goalsHome, Corners: m.cornersHome, YellowCards: 0, RedCards: 0 } },
      Participant2: { Total: { Goals: m.goalsAway, Corners: m.cornersAway, YellowCards: 0, RedCards: 0 } },
    },
  };
  m.records.push(rec);
  if (m.finalised && action === "game_finalised") m.finalSeq = m.seq;
  return rec;
}

/* --------------------------------- ticker --------------------------------- */

function tick() {
  for (const m of [...matches.values()]) {
    if (m.finalised) continue;
    const minute = simMinute(m);

    // Emit due goals.
    for (const ev of m.scoreEvents) {
      if (ev.minute <= minute && !(ev as any).done) {
        (ev as any).done = true;
        if (ev.side === "home") m.goalsHome++; else m.goalsAway++;
        sseSend(scoresClients, scoreRecord(m, "goal"));
        console.log(`[mock] GOAL ${m.home.name} ${m.goalsHome}-${m.goalsAway} ${m.away.name} (${Math.floor(ev.minute)}')`);
      }
    }

    // Occasional corners for flavour.
    if (rand() < 0.15 && minute > 0 && minute < 90) {
      if (rand() < 0.5) m.cornersHome++; else m.cornersAway++;
      sseSend(scoresClients, scoreRecord(m, "corner"));
    }

    // Heartbeat score record + odds updates.
    sseSend(scoresClients, scoreRecord(m, minute <= 0 ? "not_started" : "clock"));
    sseSend(oddsClients, oddsMessage(m, "1X2"));
    sseSend(oddsClients, oddsMessage(m, "OU"));

    // Full time.
    if (minute >= 90) {
      m.finalised = true;
      sseSend(scoresClients, scoreRecord(m, "game_finalised"));
      console.log(`[mock] FT ${m.home.name} ${m.goalsHome}-${m.goalsAway} ${m.away.name} -> game_finalised (seq ${m.finalSeq})`);
      // Schedule the next match.
      setTimeout(() => newMatch(), 8_000);
    }
  }
}

/* ------------------------- Merkle proof simulation ------------------------ */

function b32(seed: string): number[] {
  return Array.from(crypto.createHash("sha256").update(seed).digest());
}

function proofNodes(seed: string, n = 4) {
  return Array.from({ length: n }, (_, i) => ({
    hash: b32(`${seed}:${i}`),
    isRightSibling: i % 2 === 0,
  }));
}

/* ---------------------------------- HTTP ---------------------------------- */

const app = express();
app.use(express.json());

app.post("/auth/guest/start", (_req, res) => {
  res.json({ token: `mock-jwt-${crypto.randomUUID()}` });
});

app.post("/api/token/activate", (_req, res) => {
  res.json({ token: `mock-api-token-${crypto.randomUUID()}` });
});

app.get("/api/fixtures/snapshot", (_req, res) => {
  res.json(
    [...matches.values()].map((m) => ({
      FixtureId: m.fixtureId,
      StartTime: m.startWall,
      Participant1: m.home.name,
      Participant2: m.away.name,
      Participant1IsHome: true,
      CompetitionId: 72,
      Competition: "FIFA World Cup (mock replay)",
      GameState: 1,
    }))
  );
});

app.get("/api/odds/snapshot/:fixtureId", (req, res) => {
  const m = matches.get(Number(req.params.fixtureId));
  if (!m) return res.status(404).json([]);
  res.json([oddsMessage(m, "1X2"), oddsMessage(m, "OU")]);
});

app.get("/api/scores/snapshot/:fixtureId", (req, res) => {
  const m = matches.get(Number(req.params.fixtureId));
  if (!m) return res.status(404).json([]);
  res.json(m.records.slice(-25));
});

function sseEndpoint(clients: Set<express.Response>) {
  return (req: express.Request, res: express.Response) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(": connected\n\n");
    clients.add(res);
    req.on("close", () => clients.delete(res));
  };
}

app.get("/api/odds/stream", sseEndpoint(oddsClients));
app.get("/api/scores/stream", sseEndpoint(scoresClients));

app.get("/api/scores/stat-validation", (req, res) => {
  const fixtureId = Number(req.query.fixtureId);
  const seq = Number(req.query.seq);
  const statKeys = String(req.query.statKeys || "").split(",").map(Number).filter(Boolean);
  const m = matches.get(fixtureId);
  if (!m || !seq || !statKeys.length) return res.status(400).json({ error: "fixtureId, seq, statKeys required" });

  const rec = m.records.find((r) => r.seq === seq) ?? m.records[m.records.length - 1];
  const statValueFor = (key: number): number => {
    switch (key) {
      case 1: return rec.scoreSoccer.Participant1.Total.Goals;
      case 2: return rec.scoreSoccer.Participant2.Total.Goals;
      case 7: return rec.scoreSoccer.Participant1.Total.Corners;
      case 8: return rec.scoreSoccer.Participant2.Total.Corners;
      default: return 0;
    }
  };

  res.json({
    summary: {
      fixtureId,
      updateStats: { updateCount: m.records.length, minTimestamp: rec.ts, maxTimestamp: rec.ts },
      eventStatsSubTreeRoot: b32(`subtree:${fixtureId}:${seq}`),
    },
    subTreeProof: proofNodes(`sub:${fixtureId}:${seq}`),
    mainTreeProof: proofNodes(`main:${fixtureId}:${seq}`),
    eventStatRoot: b32(`eventroot:${fixtureId}:${seq}`),
    statsToProve: statKeys.map((key) => ({ statKey: key, value: statValueFor(key), seq, fixtureId })),
    statProofs: statKeys.map((key) => proofNodes(`stat:${fixtureId}:${seq}:${key}`, 3)),
  });
});

app.listen(PORT, () => {
  console.log(`[mock] TxLINE mock feed on :${PORT} (speed x${SPEED})`);
  newMatch();
  newMatch();
  setInterval(tick, 1_500);
});
