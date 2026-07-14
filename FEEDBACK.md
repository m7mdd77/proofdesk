# TxLINE API Feedback (submission requirement)

What we built against: guest auth, token activation, fixtures/odds/scores snapshots, both SSE streams, and `stat-validation` with `validateStatV2`.

## What we liked most
- **The on-chain anchoring is a real differentiator, not marketing.** `stat-validation` returning a ready-to-submit `validateStatV2` payload made trustless settlement genuinely buildable in days. The indexed multi-stat predicates (binary add/subtract + comparison) mapped naturally onto 1X2 and totals settlement.
- **The runnable devnet examples repo is excellent.** `users.ts` (JWT renewal interceptors, activation signing) and `subscription_scores_v2.ts` (exact proof payload mapping, `daily_scores_roots` derivation with u16 LE epoch day) saved us the most time of anything in the docs.
- **Free World Cup tier with instant activation** is the right onboarding: a wallet, an airdrop, one transaction, and we were streaming.
- Single normalised JSON schema across competitions, and `Pct` publishing implied probabilities alongside `Prices`, kept the pricing layer thin.

## Where we hit friction
1. **Discovering response schemas.** The API Reference pages render schemas well, but there's no single downloadable OpenAPI link surfaced from the docs nav (we eventually found `/docs/docs.yaml` via llms.txt). Also, casing differs between feeds (odds: `FixtureId`/`Ts`; scores: `fixtureId`/`ts`) and the docs warn `Seq` vs `seq` can vary by mapper — a short "field casing" note per endpoint would remove defensive code.
2. **`seq` semantics took trial and error.** The warning "never use seq=0" is documented in three places, but what makes a seq *suitable* (e.g. the `game_finalised` record for final-outcome settlement, statusId=100/period=100) is only in the devnet-examples page. A dedicated "Settlement cookbook" page would help trading use cases specifically.
3. **Stream liveness vs coverage.** An open SSE connection with no covered fixture producing data is indistinguishable from a broken pipeline. A lightweight `/api/coverage/live` (list of fixtureIds currently emitting) or periodic comment-frames with coverage info would make production health checks much easier.
4. **Odds market taxonomy.** `SuperOddsType` values and `MarketParameters` formats aren't enumerated anywhere; we branched from observed payloads as the docs suggest, but an (even non-exhaustive) table of common values would speed up market normalisation.
5. **Minor:** activation error messages (403) don't distinguish wrong-network from wrong-signature; the troubleshooting page covers it, but an error code in the response body would be quicker.

## Wishlist
- Historical odds + scores replay endpoint pairs keyed by fixture (both exist separately; a combined "replay bundle" would make backtesting one call).
- WebSocket alternative to SSE for browser-based desks.
- A devnet fixture simulator that runs continuously (like our bundled mock) so agents can be developed between live match windows.

Overall: the fastest path from zero to *cryptographically verifiable* live sports data we've used. The friction list is all documentation-surface, not architecture.
