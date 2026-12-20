# TDTV Administration Portal Implementation

## Status

This is the persistent implementation checklist. Phase 1 delivers a redesigned admin shell, truthful read-only pages against existing trusted data sources, and the authorization/audit foundation. It is **not** a complete implementation of every requested platform-management capability. See [ADMIN_DASHBOARD.md](ADMIN_DASHBOARD.md) for the phase report.

## Feature inventory

| Area | Existing state | This implementation | Remaining work |
|---|---|---|---|
| Admin app routing | Separate `admin` target, browser-path routing, trusted `PortalRouteGuard` | Adds deep links for the ten requested pages under `/admin/*` | Browser end-to-end authorization tests |
| Channels | Shared `public.channels` schema; legacy web registry is browser-local and includes defaults | Admin-only database read policy and paginated server listing; local demo assignments are excluded | Server-side create/edit/assign/suspend/archive/delete API and durable ownership relationships |
| Tournaments | Shared database records exist, but the live director engine is browser-local | Paginated read-only database directory and participant counts | Migrate engine and ownership to authoritative server records before admin mutations |
| Player identities | Database has tournament-specific participant rows; local engine has identity hints | Directory treats rows as participants and does not infer a cross-tournament identity | Verified global player identity records, match history, profile/merge workflows |
| Broadcasts | TDTV directory and secure moderation RPCs exist | Live directory previews without media URLs; current playback-session counts and trusted-admin viewer identities; confirmable moderation dialog | Server-side termination of established peer-to-peer sessions and runtime verification |
| Subscriptions | Stripe synchronization stores tier/status/period; trusted-admin RLS exists | Read-only paginated subscription directory and counts | Customer/invoice view, billing interval and price amount synchronization |
| Revenue | Stripe webhook events and subscription state exist | Revenue figures report unavailable rather than deriving amounts from tiers | Verified paid invoice/payment ledger, refunds, fees, tax, currency reporting |
| Advertisements | Permanent broadcast sponsor overlay defaults; no campaign delivery/analytics model | Clear capability state; existing local sponsor copy settings disclosed | Advertiser/campaign/creative/placement/targeting/delivery/analytics/payment backend |
| Audit | Moderation-specific audit exists; former browser log was local-only | Append-only admin audit table with server trigger for moderation events, request correlation, and trusted-admin read access | Wire all trusted admin mutations into the durable audit stream |
| Settings | Sponsor overlay defaults are browser-local; admin config only controls admin identity | Settings page distinguishes observable config from unsupported shared settings | Persisted server settings, validation, consumers, and change auditing |
| Builds/deploy | Independent Cloudflare Pages builds already exist | Admin build retains its output path and SPA routing; admin, director, and public builds pass | Deployment preview and isolated migration verification |

## Phase checklist

### Phase A — Foundation

- [x] Replace the legacy placeholder console with a responsive TDTV Admin shell.
- [x] Add navigation and deep links for all ten administration pages.
- [x] Preserve the existing trusted admin route guard and server-side authorization boundary.
- [x] Add shared paginated admin data queries and truthful loading/error/empty states.
- [x] Add a server-owned, append-only audit trail foundation and atomic moderation audit trigger.
- [ ] Add durable audit records to every privileged backend mutation; currently wired to moderation only.
- [ ] Add shared admin settings storage and server-side settings validation.

### Phase B — Operations

- [x] Read shared channels, tournaments, and tournament participant records.
- [x] Read active TDTV publications, current playback-session counts, and signed-in viewers; distinguish unavailable media.
- [ ] Implement secure channel CRUD and authorized ownership assignment.
- [ ] Move tournament-engine persistence to the authoritative database and implement guarded administration.
- [ ] Implement verified player identities, deduplication review, profile and merge operations.

### Phase C — Administration

- [x] Use existing server moderation RPCs with a reason and required administrative notes.
- [x] Provide separate end-broadcast, channel restriction, and broadcaster restriction controls.
- [x] Add append-only server audit events for moderation actions.
- [ ] Enforce session-specific termination across established viewer media connections.
- [ ] Expand durable audit event generation beyond moderation.
- [ ] Implement validated, persisted settings consumed by platform services.

### Phase D — Business intelligence

- [x] Display the existing synchronized Stripe subscription status, tier, period, and mode read-only.
- [x] Keep financial metrics unavailable when verified payment amounts are absent.
- [ ] Synchronize verified invoice/payment line items and currencies.
- [ ] Implement MRR, cash collection, refund, tax, fee, and period comparisons from server-side records.
- [ ] Add invoice history, customer display resolution, and subscription diagnostics.

### Phase E — Advertising

- [x] Show the current backend capability boundary and existing sponsor-default behavior.
- [ ] Build campaign, advertiser, creative, placement, targeting, scheduling, and payment records.
- [ ] Implement safe creative storage/validation, delivery, fair rotation, and viewer integrations.
- [ ] Implement deduplicated impression/click analytics and advertiser exports.

### Phase F — Verification

- [x] Add ten deep-link rendering checks and audit CSV escaping/formula-injection tests.
- [x] Build all three portals and lint web source.
- [x] Run the full web test suite and director/public builds after the admin integration.
- [x] Apply the ordered migration set to the isolated PGlite compatibility fixture and verify targeted RLS/functions.
- [x] Run responsive browser layout checks at 375, 768, 1024, 1440, and 1920 CSS pixel widths.
- [ ] Run the migration and authorization checks against a real isolated Supabase stack/project.
- [ ] Complete full streaming, billing, and viewer end-to-end regression against isolated service fixtures.

## Current validation

- `Set-Location web; npx tsc --noEmit --pretty false` — passed after correcting project errors and adding missing third-party declarations.
- `npm --prefix web run lint` — passed.
- `npm --prefix web test -- --run` — passed, 26 test files and 117 tests.
- `npm --prefix web run build:admin`, `build:directors`, and `build:tdtv` — passed; Vite reports large-chunk advisories.
- `node --test supabase\tests\migrations-compatibility.test.mjs supabase\tests\platform-admin-audit.test.mjs supabase\tests\stripe-subscriptions.test.mjs` — passed against isolated PGlite fixtures. Coverage includes ordered migration application, authorization and RLS checks, append-only audit behavior, and rollback of moderation state when audit append fails.
- Responsive browser checks cover all ten page headings at 375, 768, 1024, 1440, and 1920 CSS pixels. See [QA](ADMIN_DASHBOARD_QA.md).
- The PGlite test is not a real local Supabase stack. Docker/Supabase CLI were unavailable in the environment, and the available WSL distribution could not start a user session; run the remaining Supabase-native checks in an isolated staging-compatible environment.
- No production database was modified, no production secrets or payment processing were changed, and no portal was deployed.
