# Venue capacity upgrade: incomplete

**Do not deploy this change as a completed Venue upgrade.** The web registration
limit and preliminary payout-position controls have changed, but payout
settlement and authoritative enforcement are not implemented.

## Limits

| Tier | Previous web participant limit | Updated web participant limit |
| --- | ---: | ---: |
| BASIC | 16 | 16 |
| PRO | 32 | 32 |
| PRO_PLUS | 48 | 48 |
| VENUE | 100 | 128 |
| Trusted platform administrator | Unlimited | Unlimited |

Venue payout position entry was previously limited to 100 in web setup; the
new web setup and store limit is 24. Other tiers retain their previous setup
limit and do not have a new tier-specific payout cap. Existing tournaments are
not rewritten. Pricing and Stripe identifiers were not changed.

## Files changed for this work

- `web/src/lib/subscription.ts` and `subscription.test.ts`: web tier limits.
- `web/src/store/tournamentStore.ts` and `tournamentStore.test.ts`: web
  registration and payout-position checks.
- `web/src/pages/TournamentSetup.tsx` and `Tournament.tsx`: web payout
  controls and a warning about the current payout preview.
- `web/src/lib/tournament.test.ts`: web double-elimination simulations.
- `shared/src/commonTest/kotlin/com/promethean/tdiab/DoubleEliminationSimulationTest.kt`:
  shared Kotlin double-elimination simulations.
- `docs/ENTITLEMENTS.md`: participant limit specification.

## Database and enforcement

No database migration or production data changes were made. The web checks are
client-side and are not an authoritative subscription boundary. Supabase
tournament and player writes still need server-side tier checks, including
concurrency-safe registration and trusted platform-administrator handling.
The Android workspace does not yet enforce these subscription limits.
An incremental migration and verification script are still required; none
has been supplied because the required enforcement is not implemented.

## Payout behavior and remaining work

The existing payout preview uses 5% increments and rounds the prize pool to
whole dollars. It does not account for shared finishing positions; 24 entries
can include zero-valued positions. It is not suitable for finalizing the
requested Venue payouts. Implement cent-accurate calculations, tied placement
groups, an explicit resolution for cutoffs intersecting ties, exact
reconciliation, and a compact accessible editor before release. Added money,
other deductions, and payout finalization also require investigation and
implementation. The existing calculations were not presented as complete.

The Android application, administrative portal, backend and import/export
paths still require a complete entitlement and workflow audit. Large-bracket
mobile usability and performance have not been verified. Other tournament
formats and payout settlement have not been simulated for all field sizes.

## Verification performed

- Web regression suite: 20 files, 86 tests passed, including double-elimination
  fields 2 through 128 with four outcome policies and bye/match-count checks.
- Kotlin JVM double-elimination suite: passed fields 2 through 128 with four
  outcome policies and bye/match-count checks.
- Existing Kotlin/web differential fixture: passed; it is not a 128-player
  fixture.
- Web production build, web lint, and Android debug build: passed.
- Web `tsc --noEmit`: failed with existing type errors across the repository,
  including entitlement catalog typing, broadcast, tournament and test code.

These checks do not establish end-to-end subscription, payout, or mobile
readiness. No deployment, commit, push, or production migration was performed.

## Required manual actions

Complete and review the missing functionality above, create and review the
database migration and verification scripts, run full cross-platform payout
and 128-player differential tests, and manually exercise the director workflow
on a smartphone before deployment. Apply any eventual migration only through
the normal approved release process.
