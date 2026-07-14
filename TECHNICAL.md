# ProofDesk — Technical Documentation

## Core idea

ProofDesk is an autonomous in-play trading agent whose settlement layer is trustless. It consumes TxLINE's live odds and scores, prices matches with a Poisson in-play model, opens fractional-Kelly positions on detected edges, and settles each position by verifying the final result against Solana with `validateStatV2` Merkle proofs — the unique capability of the TxLINE oracle.

## Business highlights

- **Settlement nobody can dispute.** The desk's payout condition (e.g. "home won", "under 2.5") is proven against the `daily_scores_roots` Merkle root TxODDS anchors on Solana — not against a JSON response. This is the primitive B2B intermediaries, exchanges, and on-chain prediction markets need.
- **Production posture.** JWT auto-renewal, SSE resume via Last-Event-ID, exponential backoff, out-of-order sequence rejection, idempotent settlement with retry, persisted ledger, and a replay/mock harness for CI and demos.
- **Two consumers of the same feed.** The value engine trades in-play; the sharp-move detector surfaces consensus jumps as tradable intelligence — both from a single TxLINE stream subscription.

## Technical highlights

### Data ingestion
- SSE consumers for `/api/odds/stream` and `/api/scores/stream` with automatic guest-JWT renewal on 401/403, Last-Event-ID resume, and exponential reconnect backoff.
- Odds parsing uses the published `Pct` implied probabilities when well-formed, falling back to `Prices` (decimal odds ×1000); markets are normalised (`1X2`, `OU` + line) and de-margined multiplicatively.
- Score records build a per-fixture state machine (phase from `statusSoccerId`, clock, totals from `scoreSoccer`), rejecting stale sequences.

### Pricing & strategy
- Pre-match fair 1X2 calibrates per-team Poisson intensities (grid-search fit, refined; round-trips within 2pp in tests).
- In-play, intensities are scaled by remaining time (with a late-game uplift) and conditioned on the current score to price 1X2 and totals continuously.
- Edge = model probability − market implied. Entries require ≥ 4pp edge, odds within [1.2, 12], no duplicate exposure; stake = 25% Kelly capped at 5% of bankroll.

### Trustless settlement (the novel part)
1. On `action=game_finalised` (statusId=100, period=100) the agent uses the **observed** `seq` of that record (never synthetic).
2. `GET /api/scores/stat-validation?fixtureId&seq&statKeys=1,2` returns the Merkle multiproof for final goals.
3. The proven stat leaves determine the outcome; the agent encodes it as an `NDimensionalStrategy` predicate:
   - HOME: `goals(P1) − goals(P2) > 0` (binary subtract, greaterThan)
   - DRAW: `= 0`; AWAY: `< 0`
   - OVER/UNDER L: `goals(P1) + goals(P2)` vs integer threshold derived from the line
4. The payload (fixtureSummary, subTreeProof, mainTreeProof, eventStatRoot, per-stat proofs) is mapped exactly per the official examples and simulated with `validateStatV2` `.view()` against the `daily_scores_roots` PDA (epoch day u16 LE from `summary.updateStats.minTimestamp`).
5. Only a chain-confirmed predicate settles positions. One proof per outcome settles all positions on that market.

### Modes
- `MODE=devnet` — real on-chain free-tier subscription (service level 1), real streams, real `validateStatV2` simulations on program `6pW64gN1s2uqjHkn1unFeEjAwJkPGHoppGvS715wyP2J`.
- `MODE=mainnet` — free service levels 1 (60s delay) or 12 (real-time), program `9ExbZjAapQww1vfcisDmrngPinHTEfpjYRWMunJgcKaA`.
- `MODE=mock` — bundled feed replaying accelerated matches with identical payload shapes/SSE framing; proof payloads are structurally identical and clearly labelled mock. Included because World Cup group play ends before judging — the demo remains fully reproducible.

## TxLINE endpoints used

| Endpoint | Use |
|---|---|
| `POST /auth/guest/start` | guest JWT (renewed automatically) |
| `POST /api/token/activate` | API token from signed `${txSig}:${leagues}:${jwt}` |
| `GET /api/fixtures/snapshot` | fixture metadata, team names |
| `GET /api/odds/snapshot/{fixtureId}` | odds bootstrap |
| `GET /api/odds/stream` (SSE) | live consensus quotes — primary trading input |
| `GET /api/scores/snapshot/{fixtureId}` | state bootstrap |
| `GET /api/scores/stream` (SSE) | live match state + `game_finalised` trigger |
| `GET /api/scores/stat-validation` | Merkle multiproof (statKeys=1,2) for settlement |
| on-chain `subscribe` | free-tier World Cup subscription |
| on-chain `validateStatV2` (view) | trustless outcome verification |

## Stack

Node.js 20+ / TypeScript, @coral-xyz/anchor + @solana/web3.js, axios, eventsource, express + ws; zero-dependency single-file dashboard. 13 engine self-tests (`npm test`).
