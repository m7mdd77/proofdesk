# Demo Video Script (target: 4 min 30 s)

Judges score heavily on the demo video. Record at 1080p+, dashboard full-screen, terminal visible where noted. Practice once before recording.

## 0:00–0:30 — The problem
Face camera or slides.
> "Every in-play trading system has the same weak point: settlement. You trust a data vendor's JSON to tell you who won. TxLINE changes that — every update is Merkle-anchored on Solana. ProofDesk is a trading agent built around that guarantee: it trades the live feed, and settles every position with a cryptographic proof verified on-chain. No trusted settlement, anywhere in the loop."

## 0:30–1:15 — Live data ingestion (judging criterion 1)
Terminal: `npm run demo` (or devnet mode if a live match window exists).
- Show the agent log: JWT acquired, token activated, `odds-stream open`, `scores-stream open`.
- Open http://localhost:8787. Point at the LIVE badges and the matches panel updating.
> "The agent authenticates with a guest JWT, activates its API token — on devnet this is a real on-chain free-tier subscription — and consumes both SSE streams with automatic JWT renewal and Last-Event-ID resume."

## 1:15–2:15 — The trading brain
Point at the Market vs Model table.
> "TxLINE's StablePrice consensus gives us de-margined fair probabilities. From the pre-match 1X2 we calibrate each team's Poisson scoring intensity. In-play, the model re-prices every market from the live score, phase, and clock in the scores feed."
- Wait for a goal: show score change, model probabilities jumping, edges recomputing.
- Show a VALUE signal appearing in Agent Signals and the position in the Positions table (stake, odds, edge, entry state).
> "When the model sees a 4-point edge on the consensus, it sizes a fractional-Kelly position. There's a sharp-move detector running on the same stream, flagging fast consensus jumps."

## 2:15–3:30 — Trustless settlement (the differentiator)
Wait for a match to finish (mock: ~90 s per match).
- Point at the Settlement panel as cards appear.
> "Full time. The feed emits game_finalised. Now the part nobody else does: the agent requests a Merkle multiproof for the final goal stats at that exact sequence number, determines the outcome from the proven leaves, encodes it as a validateStatV2 predicate — home means goals P1 minus goals P2 greater than zero — and verifies it against the daily_scores_roots account on Solana. The position pays out because the chain confirmed the predicate, not because an API said so."
- Zoom on a settlement card: proven final score, predicate text, PROOF chip, PDA.
- Show bankroll/PnL curve.

## 3:30–4:00 — Devnet reality check
Terminal or screen recording of `MODE=devnet` startup:
- `npm run setup-wallet` output (wallet + airdrop)
- on-chain `subscribe` tx signature; paste it into Solana Explorer (devnet) and show it confirmed.
> "Everything you saw runs against TxLINE's devnet with a real on-chain subscription — the free World Cup tier. The mock replay exists so you can reproduce this demo after the group stage ends."

## 4:00–4:30 — Close
> "ProofDesk: data in, risk on, proof out. It's a working trading desk today, and the settlement layer is a building block for exchanges, market makers, and on-chain prediction markets — anywhere a payout needs to be indisputable. Built on TxLINE, settled on Solana."

## Recording checklist
- [ ] Fresh `rm -rf data/` before recording so bankroll starts at 10,000
- [ ] `MOCK_SPEED=120` gives ~45 s matches — good pacing (set in package.json demo script via env)
- [ ] Capture one WON and ideally one LOST settlement (both prove correctness)
- [ ] Show the repo README briefly at the end
- [ ] Under 5:00 total (absolute limit)
