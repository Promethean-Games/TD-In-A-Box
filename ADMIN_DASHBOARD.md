# TDTV Platform Administration

This is the status and operating guide for the TDTV administration portal. For details, see [architecture](ADMIN_DASHBOARD_ARCHITECTURE.md), [implementation inventory](ADMIN_DASHBOARD_IMPLEMENTATION.md), [deployment and migrations](ADMIN_DASHBOARD_DEPLOYMENT.md), and [QA](ADMIN_DASHBOARD_QA.md).

## Phase 1 status

**Implemented:** Ten responsive admin page surfaces; bounded reads from existing data sources; truthful unavailable/error/empty states; existing trusted admin route guard and database authorization boundary; moderation through existing privileged RPCs; append-only durable audit records for moderation; audit request correlation IDs; and audit/read access tests.

**Tested in this checkout:** Web TypeScript check, lint, all web unit tests, all three portal builds, isolated PGlite migration compatibility and security tests, and browser layout checks at 375, 768, 1024, 1440, and 1920 CSS pixels.

**Not production-verified:** No actual local Supabase stack or staging/production project was migrated or queried. PGlite is an isolated PostgreSQL-compatible test environment and does not replace Supabase Auth, PostgREST, Realtime, extensions, or schema-equivalence testing. No application was deployed.

## Page and data capability inventory

| Category | Page | Current capability |
|---|---|---|
| Operations | Overview | Existing broadcast and platform data only; service health is explicitly unknown where no health endpoint exists. |
| Operations | Channels | Trusted-admin, read-only channel directory. |
| Operations | Tournaments | Read-only shared tournament directory. New director tournaments synchronize full snapshots and participants; existing browser-local records are not imported. |
| Operations | Player Directory | Tournament participant rows; there is no verified cross-tournament player identity service. |
| Business | Revenue | Financial totals remain unavailable without verified payment/invoice amounts. |
| Business | Subscriptions | Read-only synchronized Stripe subscription status and entitlement data. |
| Business | Advertisements | Reports campaign management unavailable; no campaign delivery or analytics backend exists. |
| Administration | Moderation | Existing trusted server RPCs, reason-required actions, and durable audit events. |
| Administration | Audit Logs | Trusted-admin read-only audit history; currently records moderation actions, not every possible admin action. |
| Administration | Platform Settings | Observable configuration only; no shared settings service exists. |

Unavailable capabilities are not represented as fabricated zeroes or simulated data. The portal uses the public Supabase client; service-role and payment secrets are not shipped to the browser.

The tournament table includes connected broadcast cameras and a Director ID column that can be shown or hidden. Camera counts aggregate active browser sessions; the same physical camera used in multiple sessions may be counted more than once. Directors report live connections approximately every 20 seconds, and the admin table refreshes on the same interval. A report expires after 90 seconds without a heartbeat, so a closed or offline browser can remain visible temporarily. Network camera previews are counted only while the preview is playing; phone and USB streams can remain connected after leaving the tournament page. Unsynchronized tournaments cannot report presence, and reporting or lookup failures are displayed rather than treated as a successful zero.

## Database and security changes

`supabase/migrations/20261218040000_platform_admin_audit.sql` adds the audit event table, indexes, trusted-admin read policy, a protected append helper, request/correlation ID capture, and update/delete rejection triggers. A trigger copies the existing moderation audit row into the platform audit table in the same transaction. The migration also grants trusted admins read-only channel access. Direct client inserts, updates, and deletes to the audit table are revoked.

`supabase/migrations/20261218110000_shared_tournament_snapshots.sql` adds revisioned tournament snapshots and an owner-checked transactional save function. Deploy this migration before deploying the updated director and admin portals. Only new tournaments created after the update sync; previously saved browser-local tournaments remain local. Offline changes remain on the device until successfully synchronized, and conflicting copies require an explicit director choice. Deleted synced tournaments are retained as server tombstones so other devices can observe the deletion.

`supabase/migrations/20261219150000_tournament_camera_presence.sql` adds short-lived camera-presence leases and owner-checked reporting and trusted-admin count functions. Apply it before deploying the corresponding director and admin portal updates; it depends on the shared tournament and director entitlement migrations.

The migration depends on `20261217020000_trusted_admin_rls.sql` (`public.is_platform_admin_user()`) and `20261218010000_tdtv_broadcast_moderation.sql` (`public.tdtv_moderation_audit`). The complete current migration set passed the repository's isolated PGlite compatibility harness in timestamp order. This does not constitute execution against a local Supabase stack.

For rollback, do not edit production or remove the audit table until retention requirements have been reviewed and the records exported. In a separately reviewed rollback migration: remove `append_tdtv_moderation_admin_audit` from `tdtv_moderation_audit`; then remove the audit mutation trigger and helper functions; remove `trusted_admin_reads_platform_audit_events` and the trusted channel read policy and grant; finally drop the audit indexes/table only with approval. Preserve the existing moderation audit table and trusted-admin helper, which predate this audit extension.

No production database, secrets, payment mode, broadcast, or deployment was changed as part of this phase.

## Validation and remaining actions

See [QA](ADMIN_DASHBOARD_QA.md) for commands, viewport results, and environment limitations. Before production, run migration and RLS verification against an isolated Supabase project matching the deployment schema, review the complete pending migration set, test with non-admin/director/viewer accounts, and complete staging regression and deployment checks. See [deployment](ADMIN_DASHBOARD_DEPLOYMENT.md).
