# Tournament Engine Audit — Phase 3

## Executive summary

Non-power-of-two double-elimination fields are now generated and progressed in both the shared Kotlin engine and the web engine. Automatic byes use explicit winner/loser dependencies, do not count as played matches or losses, and distinguish confirmed empty positions from unresolved feeds. The Android and web UIs display the registered-player count, bracket size, and automatic-bye count.

The engines passed their available automated tests, including 252 tournament simulations per platform across every participant count from 2 through 64. The shared Kotlin module and Android app compile; Android lint and web lint complete without reported issues. Production readiness is **not fully verified**: there is no direct cross-platform differential simulation harness, and device/runtime persistence, concurrent updates, and live connectivity were not exercised.

## Original root cause

- The shared Kotlin double-elimination generator rejected non-power-of-two participant counts instead of constructing and progressing a bye-aware winners/losers graph.
- The web engine did not implement double-elimination routing and generated a single-elimination-style graph for that format.
- Without explicit dependency outcomes, an unfilled slot could not be distinguished from an unresolved match. Treating both alike risks stalled matches or premature advancement.

## Implementation changes

### Bracket construction and progression

- Both engines round the registered field up to the next power of two and place seeded participants in the opening bracket with empty positions at the end. This distributes automatic byes to higher seeds and avoids empty-versus-empty opening matches when mathematically avoidable.
- Both generate winners-bracket, losers-bracket, grand-final, and reset-final dependencies with matching identifiers (`wb-r{round}-{position}`, `lb-s{stage}-{position}`, and `final-grand`).
- Completed match outputs and confirmed empty outputs are tracked separately from unresolved dependencies. Single-entrant automatic advances are marked `BYE`; confirmed empty positions are also represented as `BYE` without a winner.
- A bye is not scored, assigned a table, started, counted as a played match, or recorded as a loss. The web and Android match controls prevent those operations for bye, empty, and unresolved matches.
- Double-elimination result routing checks participant identity and loss/elimination state, blocks duplicate results from affecting standings twice, and preserves grand-final reset behavior.
- Kotlin score corrections may update the score when the winner is unchanged. Changing a winner after completion is rejected because it would invalidate downstream progression.
- Old Kotlin serialized matches receive empty dependency lists by default, and the engine retains a legacy progression path for saved brackets without dependency metadata. Existing web brackets without stage metadata continue through their legacy progression path; those historical single-elimination-style graphs are not migrated because their missing losers-bracket data cannot be reconstructed safely.

### User experience

- Tournament setup summaries and bracket views show the registered count, next bracket size, and number of automatic byes (for example: “13 Registered Players · 16-Player Bracket · 3 Automatic Byes”).
- Bye and empty positions are labeled in the bracket presentation; invalid match actions are disabled in Android and rejected by the engines.
- Existing seeded/randomized setup paths and responsive layouts are retained.

### Secondary cleanup

- Removed the 21 web React hook-dependency warnings in the tournament list/detail pages.
- Replaced the missing `/vite.svg` reference with a favicon cropped from existing Promethean branding.

## Automated tournament simulations

| Platform / suite | Executed scenarios | Coverage |
|---|---:|---|
| Kotlin shared engine | 252 | Every field size 2–64; higher-seed, lower-seed, seeded-random, and forced-reset outcomes; ready-match order alternates |
| Web TypeScript engine | 252 | Same participant-count range and four outcome policies; ready-match order alternates |
| **Total** | **504** | Separate platform suites; not a shared-runtime differential test |

The simulation suites assert bracket size and bye count, no empty-versus-empty opening matches, tournament completion without stalling, unique participants and champion, exactly `N - 1` eliminated players, two losses for every eliminated player, zero or one champion loss, `2N - 2` or `2N - 1` played matches, no unresolved matches at completion, and no played bye/empty matches. The forced-reset policy verifies a completed reset final.

The Kotlin suite additionally tests bye/unresolved action guards, duplicate-result idempotence, score-only correction, winner-change rejection, exact tournament JSON round-trip, and decoding legacy match records without the dependency fields. The web suite tests bye/unresolved scoring guards, duplicate-result idempotence, and JSON save/reload of dependency metadata.

## Cross-platform consistency

**PASS — canonical graph spot-check:** Kotlin and web tests assert the same five-player opening placements, higher-seed bye allocation, and initial loser-feeder dependency IDs.

**PARTIAL — behavior comparison:** Each platform independently completes 252 simulations and checks the same core mathematical invariants. There is no automated harness that feeds identical match outcomes to both implementations and compares every match, standing, and result. Therefore complete Android/web outcome equivalence is not claimed.

## Failures discovered and corrected

| Severity | Finding | Correction |
|---|---|---|
| P1 | Non-power-of-two double-elimination fields could not be progressed by the Kotlin engine; the web graph lacked double-elimination routing. | Implemented dependency-aware double-elimination brackets, automatic bye resolution, losers-bracket routing, and reset finals in both engines. |
| P1 | Bye/empty slots could be confused with unresolved feeds, risking invalid match actions or a stalled bracket. | Added explicit source/resolved dependency metadata, distinct bye/empty states, and match-action guards. |
| P2 | A completed result could be corrected by changing its winner after downstream outcomes had already propagated. | Kotlin now allows score-only corrections and rejects winner changes that would invalidate progression. |
| P2 | Vite's HTML referenced a missing `vite.svg`. | Pointed the page to the existing-brand favicon asset. |
| P2 | Tournament page hook dependency lint warnings remained from Phase 2. | Resolved the reported dependencies; current web lint reports no warnings. |

No P0 issue was found in the executed checks.

## Verification results

| Verification | Status | Evidence / limits |
|---|---|---|
| Shared Kotlin JVM tests | **PASS** | `.\gradlew.bat :shared:jvmTest`; includes the exhaustive 252-scenario suite |
| Web automated tests | **PASS** | `npm run test -- --run` from `web`; 10 files, 42 tests |
| Web production build | **PASS** | `npm run build`; Vite completed; existing bundle-size warning remains |
| Web ESLint | **PASS** | `npm run lint`; no reported errors or warnings |
| Android debug build | **PASS** | `.\gradlew.bat :androidApp:assembleDebug` |
| Android lint | **PASS** | `.\gradlew.bat :androidApp:lintDebug` |
| Whitespace / patch check | **PASS** | `git diff --check` |
| Kotlin tournament JSON round-trip and legacy fields | **PASS** | Automated serialization tests; this is not an app restart test |
| Web tournament JSON save/reload normalization | **PASS** | Automated in-memory JSON serialization/normalization test |
| Direct canonical Kotlin/web graph comparison | **UNVERIFIED** | Matching five-player expected graph asserted independently; no differential harness |
| Platform UI parity at runtime | **UNVERIFIED** | No Android device/emulator execution during this phase |
| App restart, browser refresh, device rotation, interrupted connectivity | **UNVERIFIED** | No end-to-end persistence/network lifecycle test run |
| Concurrent result updates | **UNVERIFIED** | No concurrent writer simulation or backend integration test run |
| Alternative finals formats | **UNVERIFIED** | Standard double elimination with reset is simulated; separately configured alternative finals rules were not exercised |
| Rematch avoidance | **UNVERIFIED** | No dedicated rematch-avoidance policy or invariant is asserted; bracket routing follows the generated dependency graph |
| Tournament sizes above 64 | **UNVERIFIED** | The requested 2–64 range is fully simulated; a larger supported maximum was not established |

The production bundle still triggers Vite's existing warning for a JavaScript chunk over 500 kB. No performance improvement is claimed from bundle-size output.

## Remaining limitations

- The automated engines are separate implementations. Matching canonical graph assertions and independent invariant simulations reduce risk but do not prove exact equivalence for all input/outcome sequences.
- Persistence validation covers serialization/normalization only; it does not exercise browser storage across refresh, Android storage across process restart, or interruptions during writes.
- Simulations do not cover withdrawals/forfeits, alternative finals rules, rematch prevention, or participant fields above 64.
- The Android SDK device/emulator limitation recorded in `MOBILE_OPTIMIZATION_REPORT.md` still applies; Compose interaction, rotation, and real-device visual behavior remain unverified.
- The web build succeeds but emits the existing large-chunk advisory; no code-splitting change was made as part of this tournament-integrity task.

## Production readiness assessment

**Core engine status: automated checks pass for standard double elimination at every participant count from 2 through 64.**

**Overall production readiness: NOT FULLY VERIFIED.** Do not treat the independent simulations as evidence of tested real-device operation, concurrent persistence, network recovery, alternative finals configuration, or direct platform parity. Those scenarios require dedicated integration/device tests before production sign-off.
