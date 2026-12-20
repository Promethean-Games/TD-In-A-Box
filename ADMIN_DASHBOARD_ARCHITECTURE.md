# TDTV Administration Portal Architecture

## Application boundary

The portal is part of `web`, selected by `VITE_PORTAL_TARGET=admin` and built independently through `npm run build:admin` into `web/dist-admin`. The existing browser router and Cloudflare Pages `_redirects` support direct links under `/admin/*`. `PortalRouteGuard` continues to require the active, verified trusted `PLATFORM_ADMIN` account and a trusted Supabase admin session. Database RLS and protected RPCs remain authoritative; route checks are not a security boundary.

The new shell is in `web/src/pages/AdminConsole.tsx` and `AdminConsole.css`. `web/src/lib/adminDashboard.ts` performs bounded, paginated reads using the public Supabase client. It contains no service-role or Stripe secrets.

## Data flow and sources of truth

| Page/data | Source | Current boundary |
|---|---|---|
| Overview live broadcasts | `get_tdtv_broadcast_directory()` and viewer-presence RPCs | Directory metadata and current playback-session counts; media URLs remain unavailable |
| Channels | TDTV broadcast directory and `public.channels` | Published sessions and shared channel inventory are shown separately; inventory remains read-only with no safe web mutation/ownership API |
| Tournaments | `public.tournaments`, participant counts from `public.tournament_players` | Directory is server-backed; tournament engine and brackets in the director app remain browser-local |
| Player directory | `public.tournament_players` joined to `public.tournaments` | Tournament-specific participant records, not verified unique player identities |
| Subscriptions | `public.stripe_subscriptions` | Read-only, RLS-protected sync state; lacks invoice, price amount, and billing interval data |
| Moderation | Existing `admin_list_tdtv_moderation`, `admin_moderate_tdtv_broadcast`, `tdtv_moderation_audit` | Trusted RPCs; peer-to-peer media already established may survive the directory/restriction update |
| Audit | `public.platform_admin_audit_events` | New migration; append-only trigger copies moderation events atomically and captures request correlation. Other admin actions are not wired yet |
| Settings | Existing browser-local sponsor overlay defaults and Supabase client config | No shared settings store or service-health endpoint exists |
| Advertisements | Existing permanent sponsor overlay defaults | No campaign delivery, targeting, or verified performance backend exists |
| Revenue | Read-only `admin-revenue` Edge Function querying Stripe | Last-30-day charge/refund balance activity by currency and conservative current MRR; see `ADMIN_REVENUE_REPORTING.md` |

## Database migration

`supabase/migrations/20261218040000_platform_admin_audit.sql`:

- Adds an indexed audit event table with constrained categories/outcomes.
- Enables RLS, permits only trusted admin reads, and revokes direct client writes.
- Adds a trusted-admin append helper, captures `x-request-id` or `x-correlation-id` (otherwise a generated ID), and rejects row updates/deletes.
- Adds a `SECURITY DEFINER` trigger that copies moderation events to the audit table in the moderation transaction. It includes actor, target, reason, before/after state and outcome; it does not store secrets.
- Adds a trusted-admin `SELECT` policy to shared channels. Browser channel writes remain unavailable.

Apply after the trusted-admin and TDTV moderation migrations in a reviewed, isolated Supabase environment. The trigger depends on `public.tdtv_moderation_audit` and `public.is_platform_admin_user()`. No production migration was applied.

The repository's PGlite compatibility test applies the currently present migrations in order and exercises relevant RLS/function behavior. It is not a Supabase local-stack test and does not verify Supabase Auth, PostgREST, Realtime, or production schema equivalence.

## Compatibility and security

- Existing director, public TDTV, and default web routes remain registered independently.
- `admin.watchtdtv.com` still uses the dedicated `dist-admin` build; no Cloudflare configuration or domain was changed.
- Admin reads use `authenticated` Supabase sessions and database RLS; private Edge Function environment variables are not exposed.
- Viewer playback reports a temporary per-tab session every 20 seconds; sessions expire from counts after 90 seconds. Broadcast owners can read their counts, while only trusted administrators can see signed-in account identities. Counts are approximate client-reported sessions, not verified unique people.
- Stripe tables remain read-only in this UI and checkout behavior/feature flags are unchanged.
- The legacy browser-local channel and tournament sample data is not used to claim global platform counts.
- Dashboard `Unavailable` values mean required authoritative data is missing or could not be queried; they are not converted to zero.

## Known limitations

The requested ten-page navigation and page surfaces are present, but complete channel CRUD, tournament administration, global player identity management, full financial accounting, advertising campaigns, general audit coverage, and shared settings require backend capabilities not currently available. See `ADMIN_DASHBOARD_IMPLEMENTATION.md` for the status checklist and page-specific guides for operating boundaries.
