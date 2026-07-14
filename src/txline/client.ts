/** Typed REST access to the TxLINE data endpoints used by ProofDesk. */
import { apiClient } from "./auth";
import { Fixture, OddsUpdate, ScoreUpdate, StatValidationResponse } from "./types";

export async function getFixtures(params?: { competitionId?: number; startEpochDay?: number }): Promise<Fixture[]> {
  const res = await apiClient.get("/fixtures/snapshot", { params });
  return res.data;
}

export async function getOddsSnapshot(fixtureId: number, asOf?: number): Promise<OddsUpdate[]> {
  const res = await apiClient.get(`/odds/snapshot/${fixtureId}`, { params: asOf ? { asOf } : {} });
  return res.data;
}

export async function getScoresSnapshot(fixtureId: number, asOf?: number): Promise<ScoreUpdate[]> {
  const res = await apiClient.get(`/scores/snapshot/${fixtureId}`, { params: asOf ? { asOf } : {} });
  return res.data;
}

export async function getHistoricalScores(fixtureId: number): Promise<ScoreUpdate[]> {
  const res = await apiClient.get(`/scores/historical/${fixtureId}`);
  return res.data;
}

/**
 * Fetch a Merkle multiproof for the given stats of a score record.
 * `seq` MUST be an observed sequence from a real score record (never 0).
 */
export async function getStatValidation(
  fixtureId: number,
  seq: number,
  statKeys: number[]
): Promise<StatValidationResponse> {
  const res = await apiClient.get("/scores/stat-validation", {
    params: { fixtureId, seq, statKeys: statKeys.join(",") },
  });
  return res.data;
}
