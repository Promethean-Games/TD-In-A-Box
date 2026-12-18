# TDTV Admin Dashboard QA

## Automated checks

Run from the repository root:

```powershell
npm --prefix web run lint
npm --prefix web test -- --run src/lib/adminDashboard.test.ts src/pages/AdminConsole.test.tsx
npm --prefix web run build:admin
```

The current tests verify deep-link rendering for all ten admin pages and CSV field escaping. These are not end-to-end or authorization integration tests.

`Set-Location web; npx tsc --noEmit --pretty false` currently fails on pre-existing errors in auth/subscription types, tournament models and tests, WebRTC, browser UI types, and missing third-party declarations. The current diagnostics contain no new `AdminConsole` or `adminDashboard` type errors.

## Manual checks required

1. Use a non-admin account to request `/admin/overview` and confirm the trusted route guard denies access; repeat against direct page URLs.
2. With the authorized admin in an isolated Supabase project, verify channels, tournaments, participants, subscriptions, audit rows, and moderation data are restricted by RLS.
3. Before applying `20261218040000_platform_admin_audit.sql`, confirm the moderation migration and trusted-admin helper are installed. Afterwards verify moderation actions append an audit event and clients cannot insert/update/delete audit rows.
4. Verify unavailable financial, campaign, identity, media-preview, and service-health data remains unavailable and is never represented as zero.
5. Test moderation against a disposable broadcast only. Confirm its broadcast ID, reason, notes, refreshed directory status, and history; do not interrupt a production broadcast.
6. Exercise mobile navigation and dialogs at 390×844, 768×1024, 1280×720, 1440×900, and 1920×1080.

No Supabase migration execution, real broadcast interruption, or live payment operation has been performed.
