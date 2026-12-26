# Channel 00 backward-compatibility audit

This document records the pre-implementation production audit. The forward-only
`20261226050000_tdtv_channel_identity.sql` migration adds permanent server-side
identities and allocation; the application must use that server assignment for
publication and recovery. No migration or deployment is authorized by this
document.

## Current behavior

- Channel 00 is a virtual lobby. Its configuration and `admin_save_tdtv_lobby`
  are separate from broadcast lifecycle operations.
- `web/src/lib/channel.ts` allocates TD channels in 1000-5000 and venue channels
  in 1-100 using a browser-local registry. It excludes Channel 00. This allocation
  is not coordinated across browsers or persisted by the broadcast service.
- `web/src/pages/Tournament.tsx` selects a local channel and sends both its ID and
  number. Tournament and standalone broadcasts use the same broadcast hub and
  publication infrastructure (`web/src/lib/broadcastDirectory.ts` and
  `web/src/lib/useBroadcastController.ts`).
- The directory mapper currently substitutes `00` for a missing server response
  number. A server-authoritative implementation must not mistake that display
  fallback for a valid broadcast assignment.
- The Android application contains a remote camera sender, not a separate
  database channel allocation or publication implementation. Behavior of
  previously distributed binaries cannot be determined from the current source.
- `publish_tdtv_broadcast` requires a channel ID. It maps a missing, JSON null,
  or blank `channel_number` to `00` before writing. The broadcast table also
  defaults an omitted number to `00`; explicit SQL null violates its non-null
  constraint. The lobby guard rejects all-zero numbers and the two reserved
  system channel IDs for new or changed assignments.
- Consequently, a missing or null number in a publication payload now fails
  rather than receiving a valid channel. This is a compatibility regression; the
  earlier database behavior stored `00`, not a server-allocated number.
- The database enforces one active broadcast per channel ID, but publication does
  not globally allocate or enforce unique channel *numbers*. Administrative
  assignment checks active numeric conflicts, not permanent channel identity.
  Ended and cancelled broadcast channel IDs can be reused. Recovery and
  termination use broadcast and relay session IDs as well as channel ID.

## Reconciliation implementation

The approved direction is a persistent, server-authoritative assignment with
atomic allocation and numeric uniqueness; preserve existing valid numbers,
determine type from authoritative records where possible, and use the TD range
for an unknown legacy type. Explicit Channel 00 requests must remain rejected.
This uses a forward-only migration and coordinated application changes without
altering either applied migration. A real PostgreSQL concurrency test is included
but requires a separate, empty local test database and `psql`; PGlite tests alone
do not establish cross-session behavior.

The existing shared `public.channels` rows use UUID IDs and ownership fields,
whereas browser-created broadcast channel IDs use local registry identifiers.
Some channels may exist only in browser storage, so identity mappings and
conflicting historical assignments cannot safely be inferred from equal names
or numbers. A migration must detect unresolved conflicts and stop rather than
silently renumber. Client reconciliation must also account for an old client
that continues to display its locally stored number after a server response.
The migration refuses conflicting historical identifiers or numbers rather than
silently choosing an assignment. A global transaction-scoped advisory lock and a
unique numeric key serialize allocation and prevent reusing reserved numbers.
Existing venue channel records are imported only where their owner and number
can be established; ambiguous records abort the entire migration.

## Read-only production observations

On 2026-12-26, the linked production project contained the lobby configuration,
three default slides, visitor profile dependencies, the lobby guard trigger, and
the administrative functions. Normalized source hashes of the lobby save
function and the six inspected visitor/guard functions match the two migration
files. Inspected lobby and visitor grants and read policies matched the intended
access model. Function body matching does not prove complete equivalence of
every production object to every statement in both files.

There were seven historical broadcasts and no rows in `public.channels`.
Among those broadcast rows there were no zero or non-numeric numbers, no channel
ID associated with multiple numeric numbers, and no numeric number associated
with multiple channel IDs. These aggregate observations do not establish that
browser-only assignments are conflict-free.

No live stream, write, migration repair, or deployment was performed. Existing
automated tests do not establish correctness under concurrent allocation against
real PostgreSQL, nor do they verify legacy clients or real media sessions.
The publication contract resolves omitted, null and blank channel numbers; it
continues to reject explicit zero. This change has been exercised locally, not
against production clients or live media sessions.

To run the optional concurrency test, install `psql` and prepare a new, empty
local PostgreSQL database named `tdtv_channel_identity_test` with existing
`anon` and `authenticated` roles. Set `TDTV_CONCURRENCY_TEST_DATABASE_URL` to
that database's localhost connection URL, then run
`node --test supabase\tests\tdtv-channel-identity.test.mjs` from the repository
root. The test refuses non-local hosts and non-matching database names, creates
objects in the test database, and must never be pointed at production.

## Production migration ledger discrepancies

The following local migration versions were absent from the production ledger
at inspection. Absence from the ledger does **not** establish that their
effects are absent. In particular, the two 20261226 migrations have inspected
effects in production despite their missing ledger entries. Do not replay or
repair history without a separately reviewed reconciliation plan.

```text
20261216000000  tdtv_persistent_comments
20261216010000  tdtv_persistent_broadcasts
20261217010000  td_portal_profiles
20261217020000  trusted_admin_rls
20261217030000  provision_platform_admin
20261218010000  tdtv_broadcast_moderation
20261218020000  venue_capacity_limits
20261218030000  stripe_subscriptions
20261218040000  platform_admin_audit
20261218060000  conversion_analytics
20261218070000  director_entitlement_enforcement
20261218080000  platform_broadcast_overlays
20261218090000  admin_director_accounts
20261218100000  director_complimentary_tiers
20261218110000  shared_tournament_snapshots
20261219120000  toc_seasons
20261219130000  tdtv_channel_reuse
20261219140000  tdtv_broadcast_handoff
20261219150000  tournament_camera_presence
20261219160000  viewer_profiles
20261219170000  td_broadcast_logos
20261219180000  admin_broadcast_assignment
20261220070000  tdtv_public_bracket
20261220110000  tdtv_live_comments
20261220120000  tdtv_viewer_presence
20261221010000  player_accounts
20261221020000  tdtv_lobby_and_completed_tournaments
20261221030000  tdtv_completed_end_screen
20261221040000  player_dashboard
20261224020000  public_event_links
20261224030000  environment_platform_admins
20261226010000  tdtv_lobby_reconciliation
20261226020000  admin_visitor_directory
```

Nine production ledger versions matched local filenames. No production-only
ledger versions were found.
