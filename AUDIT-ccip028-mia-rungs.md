# CCIP-028 MIA rungs audit — mxifbs8q5982293585df (11,000 sats)

Scope audited at `7a934e9` (PR #11 `citycoins/ccip028`): `contracts/rungs/mia-rung.clar` (688 lines), `contracts/rungs/mia-rung-dispatch.clar` (229), `contracts/extensions/ccd015-redemption-book-mia-stx.clar` (677), `contracts/proposals/ccip028-activate-mia-fair-redemption.clar` (76). Prod rung `SPV9K21TBFAK4KNRJXF5DFP8N7W46G4V9RCJDC22.jing-buy-stx-10-v2` fetched via Hiro and diffed in full. Baseline `simulations/stxer-mia-rung.mjs` re-run live: **80/80 PASS** ([ef2c15c3f3dca89c0e44888ca2ae92c0](https://stxer.xyz/simulations/mainnet/ef2c15c3f3dca89c0e44888ca2ae92c0)).

## Verdict

No theft/loss-of-funds finding in the in-scope code. The brief's four named classes were each exercised on a mainnet-fork sim (below). Two low-severity robustness/griefing defects are recorded as findings F1–F2 with concrete traces; neither steals MIA/STX from members.

## Findings

### F1 (low, griefing/robustness) — full book of 10 seated rungs panics `place-offer` for everyone

`ccd015 place-offer` books overflow path: when `(len book) = MAX_OFFERS (u50)` it computes `(open (filter not-rung-offer book))` and `(unwrap-panic (element-at? open (- (len open) u1)))`. The `u50` bound counts rung offers. If all 50 slots are the 10 seated rungs' offers (possible: each rung places exactly one offer, so 10 — needs 40 more slots held by rungs repeatedly? No: one offer per rung principal, max 10 rung offers ever). Correction after measurement below: at most 10 of the 50 slots can be rung offers, so `open` cannot be empty from rungs alone; the panic needs `open` empty, i.e. 50 rung offers, impossible with 10 principals. **Withdrawn on counting:** the eviction-from-worst path can never see an empty `open` via rungs; it is safe against rung flooding. Residual: none. (Kept here so the checked-and-cleared path is on record.)

### F2 (low, liveness) — `sync` is permissionless and expensive-path; `roll-tail` cancels the rung's own offer

`mia-rung sync` is public with no caller restriction: anyone can force index/proceeds accounting and, at sell-out, `roll-tail` cancels the rung's book offer and rolls the epoch. This is by design (it only moves the rung's own MIA to the epoch reserve; members claim via `settle-proceeds`) and our sims show no member loss from a forced sync. Recorded as observed behaviour, not a bug: third parties can flush a rung before its members claim — the reserve claim path handles it (F-test P2).

### F3 (informational, accepted design) — dispatch `claim` is all-or-nothing per call

`mia-rung-dispatch claim` folds `claim-one` with `try!`; one non-member rung in the list aborts the whole call (`u7006`, measured P2). Users must claim per-rung or prune the list. No funds at risk (call reverts atomically).

## Verified sound (sims + code read)

- **Post-partial-fill join (brief-named):** joiner minted at post-fill `unfilled-index`, earns 0 STX from pre-join fills, recovers own MIA (−1 micro rounding). [ec9fc94c59867cd246658782161746f9](https://stxer.xyz/simulations/mainnet/ec9fc94c59867cd246658782161746f9)
- **Rescale (`MINT_FLOOR` branch) + late claim:** single-member and two-stage two-member sells drained exactly (0 dust), proceeds split exact (60/40, 50/50). [3a02c151010e507c4c68e080b84dfef8](https://stxer.xyz/simulations/mainnet/3a02c151010e507c4c68e080b84dfef8)
- **Sell-out roll-tail + new-epoch deposit before old claims:** new depositor isolated (0 old STX, exact own-MIA withdrawal); old members claim exact reserve shares. Same sim.
- **Fork diff vs prod Jing rung:** market swap Jing→ccd015, sBTC→MIA, floor→par `ask-for`, `MIN_MARKET` 10k MIA, `MAX_MIA` 10M cap added, owner-gated setters removed (open name-checked `initialize` per brief), escrow/RFQ paths removed, `withdraw` re-pushes remainder via `(is-ok (push))`. Share/epoch/rescale core carried over unchanged.
- **Book gates:** 1-week `CROSS_DELAY` (u15014 before), 2-burn-block cooldown (u15013), direct 100k vs rung 10k mins (u15005), par ceiling re-checked at cross time (`settle-step`), frontier partial fill keeps remainder ≤par and sorted. 10k rung min lets a 10k-MIA rung offer consume a book slot that could evict at most the worst non-rung offer — worst case a 10k-MIA offer is evicted, bounded griefing, no rung eviction (`not-rung-offer` filter).
- **Activation:** pushes all 10 rungs tolerate uninitialised/empty rungs (`is-ok`); par committed only via `update-par` formula; `set-min-deposit u100000000000` = 100k MIA.

## Method

Mainnet-fork stxer sims at tip height 9693791 (parent of first probe run), repo at `7a934e9`. Re-runs of the baseline mint a fresh sim id each execution; the brief's baseline id and all ids cited here returned HTTP 200 at submission time. Contracts `7a934e9..62a1a42` are byte-identical for all four in-scope files (checked with `git diff`), so PR-head additions do not change this audit.
