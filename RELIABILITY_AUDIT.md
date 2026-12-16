# Reliability Audit — Phase 4

## Summary

Automated tournament coverage now spans every double-elimination field size from 2 through 100. Direct comparison of a shared 13-player fixture found and corrected a Kotlin/web champion-status discrepancy. Web participant registration enforces the requested tier capacities; local persistence now reports write failures and rejects known stale cross-tab writes. Android workspace writes use serialized, synchronized temporary-file replacement and refuse to overwrite data when loading has failed.

**Overall readiness: NOT FULLY VERIFIED.** The automated suites pass, but device authorization blocks Android installation/runtime checks. The current tournament workflow has no server-backed tournament write path, so server-side entitlement enforcement and transactional multi-device conflict handling are not available to test or implement without introducing a backend workflow.

## Simulation and bracket capacity

| Result | Status | Evidence |
|---|---|---|
| Kotlin double-elimination simulation, sizes 2–100 | **PASS** | 99 field sizes × four policies = 396 completed simulations |
| Web double-elimination simulation, sizes 2–100 | **PASS** | 99 field sizes × four policies = 396 completed simulations |
| Total exhaustive simulations | **PASS** | 792 simulation runs, excluding the separate paired differential scenario |
| Policies exercised | **PASS** | Higher seed wins, lower seed wins, seeded randomized outcomes, and a forced grand-final reset |
| Bye capacity at Venue maximum | **PASS** | 100 entrants generate a 128-slot bracket with 28 automatic byes; every size asserts opening-round bracket/byes |
| Reset-final championship path | **PASS** | Forced policy makes the losers-bracket finalist win the first grand final, forces a reset, and completes the reset final |
| No-reset championship path | **PASS** | Higher-seed policy completes without a reset and leaves the champion undefeated |
| Completion invariants | **PASS** | All simulations check one champion, N−1 eliminated players, two losses per eliminated player, champion with zero or one loss, 2N−2 or 2N−1 played matches, no unresolved matches, and no played bye |

Each exhaustive run also exercises completion progression and varying match-completion orders. Existing result-correction tests continue to verify score-only correction and reject a changed winner when it would invalidate downstream progression.

## Cross-platform differential comparison

| Result | Status | Evidence |
|---|---|---|
| Shared fixture and reset-final trace | **PASS** | Fixture: 13 seeded participants, three byes, two configured tables, automatic reset rule, deterministic match-ID order, and deterministic outcomes |
| State snapshots compared | **PASS** | Initial state plus 25 result advancements (26 snapshots) compared directly |
| Compared data | **PASS** | Bracket IDs/rounds/stages, entrants, bye states, source/resolved dependencies, winner/loser destinations, logical eligibility, winners/losers routing, player wins/losses/elimination/status, standings, and champion |
| Logical match eligibility | **PASS** | Both sides normalize queue states to logical `PLAYABLE` or `WAITING` based on two distinct entrants and resolved dependencies |
| Table-ready queue parity | **UNVERIFIED** | Engines expose different `READY` scheduling behavior with limited tables; the differential compares logical eligibility, not exact assignment/queue timing |

The comparison first exposed a discrepancy: Kotlin left the champion `ACTIVE` after a completed championship while web marked the champion `COMPLETE`. Kotlin now marks the champion complete in both direct-final and reset-final completion paths; the complete trace passes.

## Subscription capacity validation

| Tier | Maximum registrants | Below / at / above boundary | 100-player bracket behavior |
|---|---:|---|---|
| Basic | 16 | **PASS** | N/A |
| Pro | 32 | **PASS** | N/A |
| Pro+ | 48 | **PASS** | N/A |
| Venue | 100 | **PASS** | **PASS** — 128 slots, 28 automatic byes |
| Internal | Uncapped | **PASS** | Not a customer subscription tier |

Web registration checks the tier limit in the tournament store before adding a player; tests exercise the actual store action at limit−1, limit, and limit+1. The tournament engine's bracket capacity remains separate and can generate a 128-slot bracket at 100 players. Pricing and paid-feature access rules were not changed.

**Server enforcement: N/A for the current workflow.** Tournament records and mutations use browser `localStorage`; Supabase is used for other features, but the tournament UI does not write tournament/player records through a server API or transactional RPC. The SQL schema has tournament tables and owner RLS policies but no participant-cap trigger. Direct server-side writes, should another client use those tables, are not protected by these client limits.

## Persistence, recovery, and concurrency

| Scenario | Status | Result / limits |
|---|---|---|
| Browser serialization/reopen of progressed bracket | **PASS** | Reload normalization retains completed result, score, players, matches, and dependency state |
| Browser storage write failure | **PASS** | Database map is updated only after `localStorage.setItem` succeeds; failure is returned to store error state and rendered by the tournament page |
| Browser refresh/reopen | **PASS** | A newly constructed database reads the previously saved tournament from the same storage key |
| Cross-tab storage-event synchronization | **PASS** | A simulated storage event hydrates the active store with the external tab's tournament |
| Stale sequential write from another tab | **PASS** | Two isolated database instances verify reopen behavior; the stale writer is rejected and refreshed to the latest tournament |
| Truly simultaneous multi-tab write race | **UNVERIFIED** | `localStorage` provides no compare-and-swap transaction; a race between version check and `setItem` cannot be ruled out |
| Duplicate result submission | **PASS** | Existing web/Kotlin tests verify idempotence; the completed result does not advance twice |
| Out-of-order remote responses / multiple devices | **N/A** | No server-backed tournament request/response path exists in the current workflow |
| Android save durability | **PASS — implementation/build** | Saves are serialized, performed off the main thread, flushed to disk, then atomically renamed; failed load prevents subsequent saves from overwriting unreadable state; UI displays save/load errors |
| Android process death/restart/rotation recovery | **UNVERIFIED** | No authorized device was available for runtime verification; Kotlin JSON compatibility tests are not a device restart test |
| Session expiration, network loss/reconnect, interrupted server submission | **N/A / UNVERIFIED** | Tournament persistence is local; authenticated remote tournament sync is not wired into the workflow |

## Competitive integrity and unsupported cases

| Case | Status | Evidence / limitation |
|---|---|---|
| Grand-final winner wins without reset | **PASS** | Higher-seed scenario across all field sizes |
| Losers-bracket finalist forces and wins reset final | **PASS** | Reset policy across all field sizes |
| Winner/score correction | **PASS — Kotlin** | Score-only corrections retain player totals; winner changes are rejected. Web has no dedicated result-correction engine action. |
| Duplicate match result | **PASS** | Existing Kotlin and web tests |
| Withdrawal / forfeit progression | **UNVERIFIED** | No withdrawal/forfeit command or web tournament-engine workflow was found |
| Rematch avoidance | **UNVERIFIED** | No rematch-avoidance policy is implemented or asserted; generated dependency topology is preserved |
| Standalone `RESET_FINAL` tournament format | **N/A / unsupported** | Kotlin format resolution has no standalone engine for this enum value; the supported reset rule is the reset final within double elimination |
| Existing saved tournament compatibility | **PASS — serialization** | Kotlin defaults missing dependency fields and keeps its legacy route; web normalizes legacy records. No production records were changed. |

## Android build and device runtime

| Check | Status | Result |
|---|---|---|
| Android debug APK build | **PASS** | `:androidApp:assembleDebug` completed successfully |
| Android lint | **PASS** | `:androidApp:lintDebug` completed successfully |
| Physical device ADB authorization | **FAIL — environment blocker** | Windows enumerated a OnePlus/Qualcomm USB composite device, but no phone serial appeared in `adb devices`; its MTP interface reported an error. |
| ADB device list | **FAIL — environment blocker** | Only the previously installed `emulator-5554` appeared, as `unauthorized`/`offline`; no authorized physical target was available |
| APK install / launch / screenshots / Logcat | **UNVERIFIED** | Not attempted against the wrong/offline target; no device data was erased or modified |
| Rotation, background/resume, app restart, touch/responsive checks | **UNVERIFIED** | Requires authorized ADB or hands-on device testing |
| Previous emulator crash root cause | **UNVERIFIED** | Phase 2 recorded Windows process exit `-1073741819`. Phase 4 found conflicting ADB versions (legacy `C:\Android\adb.exe` versus SDK ADB 1.0.41); a read-only software-rendered launch did not produce an authorized device. The version mismatch is an environmental issue, not proven to be the original crash cause. |

**Required manual device step:** unlock the phone, enable Developer options and USB debugging, select a USB mode that exposes the ADB interface, then accept the host RSA authorization prompt. After it appears as `device` (not `unauthorized`) in SDK `adb devices -l`, install with `adb install -r` to preserve the app's existing data, then run UI, rotation, background/restart, screenshot, and Logcat checks. Do not clear app data or factory-reset the phone.

## Regression verification

| Check | Status | Result |
|---|---|---|
| Web automated tests | **PASS** | 12 test files, 52 tests |
| Web build | **PASS** | Vite production build completed; the existing >500 kB JavaScript chunk advisory remains |
| Web lint | **PASS** | `npm run lint` |
| Shared Kotlin JVM tests | **PASS** | `:shared:jvmTest`, including 396 double-elimination simulations |
| Android build and lint | **PASS** | `:androidApp:assembleDebug :androidApp:lintDebug` |
| Patch whitespace check | **PASS** | `git diff --check` |
| Production data changes | **N/A** | No production data was modified |
| Commit, push, or deployment | **N/A** | None performed |

## Outstanding production blockers and manual verification

1. Obtain USB debugging authorization for the physical OnePlus device and complete the runtime checks listed above; APK installation and visual/runtime verification remain **UNVERIFIED**.
2. If tournament persistence is moved to Supabase or another server, add a transactional participant-cap check and optimistic concurrency/version mechanism on that server before claiming server-side tier enforcement or multi-device conflict safety.
3. Decide whether true simultaneous multi-tab writes need a transactional backend; current stale-sequential-write rejection cannot provide atomic localStorage compare-and-swap.
4. Define and test withdrawal/forfeit behavior and any desired rematch-avoidance policy before representing those cases as supported.

**Production readiness: NOT FULLY VERIFIED.** Automated rules, cap boundaries, extended simulations, and one direct cross-platform reset-final trace pass. Device lifecycle, actual concurrent writes, and server-enforced capacity remain open verification items.
