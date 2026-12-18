# Venue capacity upgrade: incomplete

**Do not deploy as a completed upgrade.** Web payout previews and a shared
Kotlin calculator implement the new rounding policy, but native account
integration, backend payout settlement, and database verification are still
outstanding.

## Limits

| Tier | Previous web participant limit | Updated web participant limit |
| --- | ---: | ---: |
| BASIC | 16 | 16 |
| PRO | 32 | 32 |
| PRO_PLUS | 48 | 48 |
| VENUE | 100 | 128 |
| Trusted platform administrator | Unlimited | Unlimited |

Venue payout position entry is limited to 24 in the web setup and store.
The prior web setup allowed 100. Other tiers retain their previous setup limit;
no new lower-tier payout cap was introduced. Existing tournaments are not
rewritten. No pricing, product ID, or price ID was changed by this work.

## Implementation and files

- `web/src/lib/subscription.ts`, `web/src/store/tournamentStore.ts`,
  `web/src/pages/TournamentSetup.tsx`: web tier limits and checks from the
  preceding pass.
- `shared/src/commonMain/kotlin/com/promethean/tdiab/domain/TournamentCore.kt`:
  shared Kotlin tier capacity values. These are not yet wired to a native
  authenticated account.
- `web/src/lib/payout.ts` and `shared/src/commonMain/kotlin/com/promethean/tdiab/domain/PayoutCalculator.kt`:
  integer-cent group payout calculators.
- `web/src/lib/tournament.ts` and `web/src/pages/Tournament.tsx`: web preview,
  tie cutoff validation, stored added money and other deductions, and
  withholding recipient payout standings if completed bracket groups cannot
  be verified.
- `test-fixtures/payout-policy.json`, `web/src/lib/payout.test.ts`,
  `shared/src/commonTest/kotlin/com/promethean/tdiab/PayoutCalculatorTest.kt`,
  `shared/src/jvmMain/kotlin/com/promethean/tdiab/PayoutFixtureHarness.kt`, and
  `shared/build.gradle.kts`: payout tests and shared fixture runner.
- `supabase/migrations/20261218020000_venue_capacity_limits.sql`,
  `VENUE_CAPACITY_MIGRATION.sql`, and `VENUE_CAPACITY_VERIFICATION.sql`:
  proposed database triggers, an index, and read-only verification.
- `docs/ENTITLEMENTS.md`, web entitlement/store tests, and Kotlin/web bracket
  simulations were updated in the preceding pass.

## Entitlement enforcement and database

The proposed migration checks tournament-owner subscription tiers for new
registrations and serializes registration through a tournament-row lock. It
checks new or changed Venue payout-position values and uses the existing
trusted platform-admin predicate for administrative bypass. It does not
rewrite existing tournament rows. The migration and verification query have
**not** been run: no local PostgreSQL server or `psql` was available, and no
production migration was attempted. Concurrency, RLS, service-role, and
legacy-data behavior require database integration tests before release.

Web tournaments currently run in local storage, not through these Supabase
tables. Consequently the SQL checks do not make those local operations
authoritative. The native workspace currently has no authenticated
subscription integration and does not enforce the shared limits.

## Payout behavior

The calculators take group allocations in basis points or fixed group cents.
They calculate non-first recipients with whole-dollar half-up rounding, keep
tied recipients equal, and assign the residual cents to first place. They reject
over-allocation, negative awards, positive pools too small to pay all positions,
and results that violate payout ordering. Percentage allocations must total
100%; fixed group allocations must exactly equal the pool. The displayed
first-place adjustment is relative to the intended first-place allocation
rounded to the nearest cent.

The web preview calculates entry and green fees, added money, and other
deductions in cents. It supports editable percentage shares in 1% increments,
and shows placement group totals and individual amounts. A cutoff that splits
a predicted tie group is rejected; choose a different cutoff to resolve it.
Existing local tournament files default the new monetary fields to zero.
Predicted placement groups are compared against completed bracket results
before showing named payout standings.

There is **no finalization or payment-record workflow**. The fixed-allocation
calculator is not connected to a web or Android fixed-dollar editor, and
backend payout calculations are not implemented. Predicted groups for
irregular fields and nonstandard formats need further validation; named
standings are withheld if they do not match completed bracket groups. The
underlying stored tournament standings also require a separate correction to
derive placement groups from elimination stages instead of wins/seeding.
The current UI does not yet provide compact group editing, an explicit
settlement resolution record, or a full audit trail.

## Verification

- Web regression suite: 22 files and 99 tests passed, including 2–128 player
  double-elimination simulations, 1–24 percentage position counts, a
  128-player 24-position preview, tied groups, invalid small pools, and the
  existing Kotlin/web bracket differential fixture.
- After that suite, the extended web tournament and payout tests passed with
  four completed 128-player double-elimination simulations, each using 24
  payout positions and checking reconciliation. These simulations include
  the reset-final outcome.
- Five deterministic payout fixtures passed in web and Kotlin, covering
  fractional pools, half-up rounding, positive and negative first-place
  adjustments, ties, and invalid allocations. The fixture runner executes
  the same expected values; Android UI and a backend calculator have not been
  compared.
- Targeted Kotlin payout and entitlement tests, shared fixture runner, and
  Android debug build passed.
- Web lint and production build passed. Previous `tsc --noEmit` reported
  existing repository type errors; a clean type-check has not been established.
- The previous pass ran the Kotlin double-elimination suite through 128.
  Smartphone usability, performance, nonstandard-format standings, and a
  complete 128-player Kotlin/web payout-settlement differential remain untested.

## Required actions

Finish authenticated native entitlement enforcement and payout UI; implement
and test authoritative backend payout settlement and duplicate-payment
prevention; correct and validate actual placement-group standings for each
format; run the migration and concurrent registration tests against an
isolated Supabase database; perform cross-platform financial and smartphone
acceptance testing; then review migration and deployment through the normal
release process. No production data was modified and nothing was deployed,
pushed, or committed in this pass.
