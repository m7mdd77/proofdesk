/** TxLINE payload types (shapes per https://txline.txodds.com/api-reference). */

/** /api/odds/snapshot/{fixtureId}, /api/odds/stream */
export interface OddsUpdate {
  FixtureId: number;
  MessageId: string;
  Ts: number;
  Bookmaker: string;
  BookmakerId: number;
  /** market type, e.g. result / handicap / totals style markets */
  SuperOddsType: string;
  InRunning: boolean;
  GameState?: string;
  MarketParameters?: string; // e.g. line "2.5" for totals
  MarketPeriod?: string;     // e.g. "Total", "H1"
  PriceNames?: string[];     // e.g. ["1","X","2"] or ["Over","Under"]
  Prices?: number[];         // decimal odds scaled x1000
  Pct?: string[];            // implied probabilities as "0.512" strings, or "NA"
}

/** /api/fixtures/snapshot */
export interface Fixture {
  FixtureId: number;
  StartTime: number;
  Participant1: string;
  Participant2: string;
  Participant1IsHome: boolean;
  CompetitionId?: number;
  Competition?: string;
  GameState?: number; // 1 scheduled, 6 cancelled
  [k: string]: unknown;
}

/** Soccer per-period score block */
export interface SoccerPeriodScore {
  Goals?: number;
  YellowCards?: number;
  RedCards?: number;
  Corners?: number;
}

export interface SoccerScore {
  Participant1?: Record<string, SoccerPeriodScore>;
  Participant2?: Record<string, SoccerPeriodScore>;
}

/** /api/scores/snapshot/{fixtureId}, /api/scores/stream (soccer subset, tolerant) */
export interface ScoreUpdate {
  fixtureId: number;
  gameState?: string;
  startTime?: number;
  competitionId?: number;
  participant1Id?: number;
  participant2Id?: number;
  participant1IsHome?: boolean;
  action: string; // "goal", "kickoff", "game_finalised", ...
  id?: number;
  ts: number;
  seq: number;
  statusId?: number | string;
  statusSoccerId?: number | string;
  period?: number;
  type?: string; // "Soccer"
  confirmed?: boolean;
  clock?: { running?: boolean; seconds?: number };
  scoreSoccer?: SoccerScore;
  dataSoccer?: Record<string, unknown>;
  [k: string]: unknown;
}

/** /api/scores/stat-validation response (validateStatV2 shape) */
export interface ProofNodeApi {
  hash: number[] | string;
  isRightSibling: boolean;
}

export interface StatValidationResponse {
  summary: {
    fixtureId: number;
    updateStats: {
      updateCount: number;
      minTimestamp: number;
      maxTimestamp: number;
    };
    eventStatsSubTreeRoot: number[] | string;
  };
  subTreeProof: ProofNodeApi[];
  mainTreeProof: ProofNodeApi[];
  eventStatRoot: number[] | string;
  statsToProve: Array<Record<string, unknown>>; // ScoreStat objects (statKey, value, ...)
  statProofs: ProofNodeApi[][];
}

/** Soccer full-game stat keys (see docs /documentation/scores/soccer-feed) */
export const STAT_KEYS = {
  P1_GOALS: 1,
  P2_GOALS: 2,
  P1_YELLOWS: 3,
  P2_YELLOWS: 4,
  P1_REDS: 5,
  P2_REDS: 6,
  P1_CORNERS: 7,
  P2_CORNERS: 8,
} as const;

/** Soccer phase ids (statusSoccerId) */
export const SOCCER_PHASES: Record<number, string> = {
  1: "NS", 2: "H1", 3: "HT", 4: "H2", 5: "F", 6: "WET", 7: "ET1", 8: "HTET",
  9: "ET2", 10: "FET", 11: "WPE", 12: "PE", 13: "FPE", 14: "I", 15: "A",
  16: "C", 17: "TXCC", 18: "TXCS", 19: "P", 100: "FINALISED",
};
