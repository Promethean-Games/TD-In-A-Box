# TDTV broadcast infrastructure audit

## Status summary

| Area | Result | Evidence / limitation |
|---|---|---|
| Persistent broadcast directory implementation | PASS (code) | Supabase migration, owner-only RPCs and safe public directory projection added. Migration has not been applied to any database. |
| Director schedule/publication workflow | PASS (code) | Tournament broadcast panel schedules, updates, starts, returns to standby, ends and cancels listings through authenticated RPCs. |
| Subscription and publication-owner enforcement | PARTIAL (static review) | Mutation RPCs check the authenticated profile, active status, TD/Venue role and PRO_PLUS/VENUE tier; verified platform admins retain their existing internal entitlement. Existing publication rows are scoped to `auth.uid()`. The app's tournament records are browser-local and there is no server-side tournament ownership record to verify that the caller owns the submitted tournament ID. |
| Anonymous viewer access | PASS (static review) | Public reads expose only channel/schedule/status, tournament title, venue, format, time zone and restricted display text. Owner IDs, tournament IDs, players, credentials and camera URLs are not in the public directory projection. |
| Cross-device publication and schedule synchronization | UNVERIFIED | Requires the migration to be applied and the project configured. No project/database credentials or local PostgreSQL/Docker runtime are available here. |
| Public directory real-time refresh | PASS (code) | Safe directory table subscription plus 45-second RPC reconciliation; initial read failures are reported and retried. |
| Lifecycle heartbeat/expiry | PASS (code), UNVERIFIED (runtime) | Host sends authenticated heartbeats every 30 seconds; public/owner RPCs report LIVE as INTERRUPTED after 90 seconds without one. Timer and expiration behavior were not exercised against a database. |
| Browser build, lint and web tests | PASS | Production build and lint succeeded; the complete suite passes 66 tests, including the Kotlin differential integration test. |
| TypeScript project check | FAIL (pre-existing issues) | `tsc --noEmit` reports numerous existing errors in auth/subscription, tournament models/tests, WebRTC, turn credentials, third-party declarations and UI types. The TDTV directory nullability error encountered during integration was fixed. |
| Database migration execution | UNVERIFIED | `psql`, Docker and the Supabase CLI are unavailable. SQL was statically reviewed but not executed. |
| Cross-platform differential fixture | PASS (one fixture) | The Kotlin and web tournament engines produce matching normalized results after each step for the checked double-elimination/reset-final fixture. This does not substitute for the wider tournament simulation matrix. |
| Cross-device video delivery | UNVERIFIED | Existing WebRTC relay is retained; no independent host/viewer devices or live backend session were available to test a media connection. |

## Implemented architecture

- `web/src/lib/broadcastDirectory.ts` calls Supabase RPCs, keeps public and owner-only results in separate in-memory maps, subscribes to changes in the safe directory projection, and reconciles periodically. Browser storage remains a compatibility cache only.
- `web/src/lib/broadcast.ts` maps server directory entries into existing viewer channels. Public-only builds do not include local-storage publications, including on direct channel lookup, and viewer subscriptions now react to directory Realtime refreshes.
- `web/src/pages/Tournament.tsx` provides explicit schedule/update, go-live, standby, end and cancel actions. Editing a schedule passes the last observed `updated_at`; server-side row locking and a version check reject stale writes. Status transitions are row-locked and repeated identical submissions are idempotent.
- `supabase/migrations/20261216010000_tdtv_persistent_broadcasts.sql` adds owner-private state and a public-safe directory projection, secured RPCs, RLS/grants, lifecycle transitions, entitlement checks, schedule validation, safe `public_info` allowlisting, realtime publication, and heartbeat expiry.
- `web/src/pages/TdtvViewer.tsx` uses only public directory-backed publications on the standalone domain and retains refreshable channel deep links. It does not derive public loop content from local tournament/player records.
- `web/src/store/tournamentStore.ts` closes the tournament's broadcast comment room at tournament completion. Broadcast lifecycle changes also clear comments; room keys use unique broadcast IDs rather than reusable channel IDs.
- The database publication RPC rejects the conventional `channel-info` ID and an `Info` title. The application still performs canonical channel-name checks client-side; because channel assignments are not stored in the backend, a nonstandard Info channel ID cannot be independently resolved by SQL.

## API

| RPC | Access | Purpose |
|---|---|---|
| `get_tdtv_broadcast_directory()` | `anon`, `authenticated` | Read intentionally published fields; stale live records are represented as interrupted. |
| `get_my_tdtv_broadcasts()` | `authenticated` | Read only the caller's publications, including private tournament IDs. |
| `publish_tdtv_broadcast(p_payload jsonb)` | `authenticated` with server-side entitlement | Create or update one publication per owner/tournament; requires the observed version for edits. |
| `update_tdtv_broadcast_status(p_channel_id text, p_status text, p_expected_updated_at timestamptz)` | `authenticated` with server-side entitlement | Owner-checked lifecycle transition with row locking and optimistic concurrency. |
| `heartbeat_tdtv_broadcast(p_channel_id text)` | `authenticated` with server-side entitlement | Keep a live publication active while its host is connected. |

The public projection intentionally does not contain `owner_id`, `tournament_id`, tournament bracket/player data, camera IDs, stream URLs, private keys or authentication tokens. `public_info` accepts only short string values for `now`, `next`, `round` and `location`.
Each entry receives a distinct UUID broadcast ID, separate from its public channel ID and private tournament ID.

## Security, entitlements and concurrency

The client entitlement gate is retained for usability, but database authorization is authoritative. The migration permits active TD/Venue Admin accounts at Pro+ or Venue and verified active Platform Admin accounts, matching the existing entitlement model. Public access is read-only. Direct mutation of the tables is revoked; security-definer RPCs use a constrained search path and scope existing publication mutations to `auth.uid()`.

The current app stores tournament records in browser-local state rather than a canonical server table. The RPC therefore proves ownership of a TDTV publication, but cannot prove that the caller owns the tournament ID supplied when first publishing it. A production deployment must either accept this limitation explicitly or first introduce an authoritative server-side tournament ownership mechanism; client-supplied IDs alone are not proof.

Schedule writes serialize by authenticated owner and tournament, and an edit must present the previous `updated_at`. Status writes lock the owner’s row, reject stale versions, enforce legal transitions and treat a repeated current status as an idempotent retry. These guarantees are statically present but need database concurrency tests before production use.

## Video delivery and operating costs

The directory is metadata synchronization, not video storage or transport. Existing `liveRelay.ts` uses Supabase Realtime broadcast topics for WebRTC signaling and establishes a separate peer connection for each viewer. A director’s browser must remain online with the source stream active. If ICE can establish a direct peer path, video flows between devices; otherwise TURN relays it and consumes relay bandwidth. Capacity and actual costs depend on viewer count, bitrate, network conditions and the configured TURN provider; no reliable cost estimate or concurrent-viewer limit can be claimed from repository evidence. No new paid service was added.

## Verification performed

- `npm run build`: PASS (Vite production build; emitted the existing >500 kB chunk-size advisory).
- `npm run lint`: PASS.
- `npx vitest run`: PASS, 66 tests including `src/lib/tournament.differential.test.ts`. The integration wrapper invokes `gradlew.bat` through `cmd.exe` on Windows; the direct differential check completes successfully.
- `npx tsc --noEmit`: FAIL due to broad existing repository type errors. The full error output includes unrelated modules and tests; no migration execution or runtime Supabase calls are represented by this check.
- No production data was queried or changed. No migration was applied, and no DNS, deployment, commit or push was made.

## Remaining blockers and required verification

1. Apply the migration to a non-production Supabase environment, then test migration rollback and upgrade behavior before production approval.
2. With isolated users and tournaments, exercise Director A/B publication, anonymous discovery, schedule changes, owner isolation, unauthorized mutations, heartbeat expiry/recovery, duplicate requests and stale concurrent edits.
3. Use separate devices/browser contexts to verify directory refresh and direct channel navigation. Connect a real host and viewer to test WebRTC video independently of metadata synchronization.
4. Measure TURN and Realtime load under the expected number of viewers and determine provider billing/capacity from the configured account.
5. Resolve the pre-existing repository TypeScript errors. The differential integration fixture now runs through Vitest, but only its currently configured fixture is covered.

**Production readiness: NOT READY.** The client and migration implementation are in place, but the backend migration has not been applied or exercised. Authoritative tournament ownership is unavailable in the current data architecture, and independent-device directory/video verification is still outstanding.

## Deployment and rollback

Deploy code and migration only after review and isolated-environment tests. Back up the database before applying the migration. Roll back by reverting the web deployment and, only if no published records need preservation, removing the two TDTV tables, functions, grants and realtime publication entry created by the migration. Do not drop or alter shared Supabase infrastructure without confirming it is unused. This work did not deploy or alter production.
