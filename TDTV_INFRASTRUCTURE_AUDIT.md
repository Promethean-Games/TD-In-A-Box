# TDTV broadcast infrastructure audit

## Status summary

| Area | Result | Evidence / limitation |
|---|---|---|
| Persistent broadcast directory implementation | PASS (code) | Supabase migration, owner-only RPCs and safe public directory projection added. Migration has not been applied to any database. |
| Director schedule/publication workflow | PASS (code) | Tournament broadcast panel schedules, updates, starts, returns to standby, ends and cancels listings through authenticated RPCs. |
| Subscription and ownership enforcement | PASS (static review) | Mutation RPCs check the authenticated profile, active status, TD/Venue role and PRO_PLUS/VENUE tier; verified platform admins retain their existing internal entitlement. Each mutation additionally matches the row to `auth.uid()`. Runtime authorization tests remain unverified. |
| Anonymous viewer access | PASS (static review) | Public reads expose only channel/schedule/status, tournament title, venue, format, time zone and restricted display text. Owner IDs, tournament IDs, players, credentials and camera URLs are not in the public directory projection. |
| Cross-device publication and schedule synchronization | UNVERIFIED | Requires the migration to be applied and the project configured. No project/database credentials or local PostgreSQL/Docker runtime are available here. |
| Public directory real-time refresh | PASS (code) | Safe directory table subscription plus 45-second RPC reconciliation; initial read failures are reported and retried. |
| Lifecycle heartbeat/expiry | PASS (code), UNVERIFIED (runtime) | Host sends authenticated heartbeats every 30 seconds; public/owner RPCs report LIVE as INTERRUPTED after 90 seconds without one. Timer and expiration behavior were not exercised against a database. |
| Browser build, lint and web tests | PASS | Production build and lint succeeded; 65 tests passed, including a new assertion that public-only views exclude local-only publications. |
| TypeScript project check | FAIL (pre-existing issues) | `tsc --noEmit` reports numerous existing errors in auth/subscription, tournament models/tests, WebRTC, turn credentials, third-party declarations and UI types. The TDTV directory nullability error encountered during integration was fixed. |
| Database migration execution | UNVERIFIED | `psql`, Docker and the Supabase CLI are unavailable. SQL was statically reviewed but not executed. |
| Cross-device video delivery | UNVERIFIED | Existing WebRTC relay is retained; no independent host/viewer devices or live backend session were available to test a media connection. |

## Implemented architecture

- `web/src/lib/broadcastDirectory.ts` calls Supabase RPCs, keeps public and owner-only results in separate in-memory maps, subscribes to changes in the safe directory projection, and reconciles periodically. Browser storage remains a compatibility cache only.
- `web/src/lib/broadcast.ts` maps server directory entries into existing viewer channels. Public-only builds do not include local-storage publications.
- `web/src/pages/Tournament.tsx` provides explicit schedule/update, go-live, standby, end and cancel actions. Editing a schedule passes the last observed `updated_at`; server-side row locking and a version check reject stale writes. Status transitions are row-locked and repeated identical submissions are idempotent.
- `supabase/migrations/20261216010000_tdtv_persistent_broadcasts.sql` adds owner-private state and a public-safe directory projection, secured RPCs, RLS/grants, lifecycle transitions, entitlement checks, schedule validation, safe `public_info` allowlisting, realtime publication, and heartbeat expiry.
- `web/src/pages/TdtvViewer.tsx` uses only public directory-backed publications on the standalone domain and retains refreshable channel deep links. It does not derive public loop content from local tournament/player records.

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

The client entitlement gate is retained for usability, but database authorization is authoritative. The migration permits active TD/Venue Admin accounts at Pro+ or Venue and verified active Platform Admin accounts, matching the existing entitlement model. Public access is read-only. Direct mutation of the tables is revoked; security-definer RPCs use a constrained search path and verify ownership.

Schedule writes serialize by authenticated owner and tournament, and an edit must present the previous `updated_at`. Status writes lock the owner’s row, reject stale versions, enforce legal transitions and treat a repeated current status as an idempotent retry. These guarantees are statically present but need database concurrency tests before production use.

## Video delivery and operating costs

The directory is metadata synchronization, not video storage or transport. Existing `liveRelay.ts` uses Supabase Realtime broadcast topics for WebRTC signaling and establishes a separate peer connection for each viewer. A director’s browser must remain online with the source stream active. If ICE can establish a direct peer path, video flows between devices; otherwise TURN relays it and consumes relay bandwidth. Capacity and actual costs depend on viewer count, bitrate, network conditions and the configured TURN provider; no reliable cost estimate or concurrent-viewer limit can be claimed from repository evidence. No new paid service was added.

## Verification performed

- `npm run build`: PASS (Vite production build; emitted the existing >500 kB chunk-size advisory).
- `npm run lint`: PASS.
- `npx vitest run --exclude src/lib/tournament.differential.test.ts`: PASS, 65 tests.
- `npx tsc --noEmit`: FAIL due to broad existing repository type errors. The full error output includes unrelated modules and tests; no migration execution or runtime Supabase calls are represented by this check.
- No production data was queried or changed. No migration was applied, and no DNS, deployment, commit or push was made.

## Remaining blockers and required verification

1. Apply the migration to a non-production Supabase environment, then test migration rollback and upgrade behavior before production approval.
2. With isolated users and tournaments, exercise Director A/B publication, anonymous discovery, schedule changes, owner isolation, unauthorized mutations, heartbeat expiry/recovery, duplicate requests and stale concurrent edits.
3. Use separate devices/browser contexts to verify directory refresh and direct channel navigation. Connect a real host and viewer to test WebRTC video independently of metadata synchronization.
4. Measure TURN and Realtime load under the expected number of viewers and determine provider billing/capacity from the configured account.
5. Execute the full TypeScript check once the unrelated baseline errors are resolved; the Kotlin differential integration test remains a separate known hang and was excluded from the web regression run.

**Production readiness: NOT READY.** The client and migration implementation are in place, but the backend migration has not been applied or exercised, and independent-device directory/video verification is still outstanding.

## Deployment and rollback

Deploy code and migration only after review and isolated-environment tests. Back up the database before applying the migration. Roll back by reverting the web deployment and, only if no published records need preservation, removing the two TDTV tables, functions, grants and realtime publication entry created by the migration. Do not drop or alter shared Supabase infrastructure without confirming it is unused. This work did not deploy or alter production.
