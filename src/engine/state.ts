/** Per-fixture live match state assembled from the TxLINE scores feed. */
import { ScoreUpdate, SOCCER_PHASES } from "../txline/types";

export interface MatchState {
  fixtureId: number;
  name?: string;
  home?: string;
  away?: string;
  phase: string;             // NS,H1,HT,H2,F,...,FINALISED
  clockSeconds?: number;
  clockRunning?: boolean;
  goalsHome: number;
  goalsAway: number;
  cornersHome: number;
  cornersAway: number;
  redsHome: number;
  redsAway: number;
  lastAction?: string;
  lastSeq: number;
  lastTs: number;
  finalised: boolean;
  finalSeq?: number;         // seq of the game_finalised record (for proofs)
}

const states = new Map<number, MatchState>();

export function allMatches(): MatchState[] {
  return [...states.values()].sort((a, b) => b.lastTs - a.lastTs);
}

export function getMatch(fixtureId: number): MatchState | undefined {
  return states.get(fixtureId);
}

export function labelMatch(fixtureId: number, home: string, away: string) {
  const s = ensure(fixtureId);
  s.home = home;
  s.away = away;
  s.name = `${home} vs ${away}`;
}

function ensure(fixtureId: number): MatchState {
  let s = states.get(fixtureId);
  if (!s) {
    s = {
      fixtureId, phase: "NS", goalsHome: 0, goalsAway: 0,
      cornersHome: 0, cornersAway: 0, redsHome: 0, redsAway: 0,
      lastSeq: 0, lastTs: 0, finalised: false,
    };
    states.set(fixtureId, s);
  }
  return s;
}

function phaseOf(u: ScoreUpdate): string {
  const raw = u.statusSoccerId ?? u.statusId;
  if (typeof raw === "number") return SOCCER_PHASES[raw] ?? String(raw);
  if (typeof raw === "string" && raw) return raw;
  return "NS";
}

/** Apply one scores-feed record; returns the updated state, or null if stale. */
export function applyScoreUpdate(u: ScoreUpdate): MatchState | null {
  if (!u || typeof u.fixtureId !== "number") return null;
  const s = ensure(u.fixtureId);
  if (typeof u.seq === "number" && u.seq < s.lastSeq) return null; // out of order

  s.lastSeq = u.seq ?? s.lastSeq;
  s.lastTs = u.ts ?? s.lastTs;
  s.lastAction = u.action;
  s.phase = phaseOf(u);
  if (u.clock) {
    s.clockSeconds = u.clock.seconds;
    s.clockRunning = u.clock.running;
  }

  const p1 = u.scoreSoccer?.Participant1?.Total;
  const p2 = u.scoreSoccer?.Participant2?.Total;
  if (p1) {
    s.goalsHome = p1.Goals ?? s.goalsHome;
    s.cornersHome = p1.Corners ?? s.cornersHome;
    s.redsHome = p1.RedCards ?? s.redsHome;
  }
  if (p2) {
    s.goalsAway = p2.Goals ?? s.goalsAway;
    s.cornersAway = p2.Corners ?? s.cornersAway;
    s.redsAway = p2.RedCards ?? s.redsAway;
  }

  // Final settlement record: action=game_finalised with statusId/period = 100.
  if (u.action === "game_finalised" || Number(u.statusId) === 100 || Number(u.period) === 100) {
    s.finalised = true;
    s.finalSeq = u.seq;
    s.phase = "FINALISED";
  }
  return s;
}
