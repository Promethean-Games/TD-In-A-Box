# TDTV Admin Dashboard QA

## Automated checks

Run from the repository root:

```powershell
Set-Location web; npx tsc --noEmit --pretty false
npm --prefix web run lint
npm --prefix web test -- --run
npm --prefix web run build:admin
npm --prefix web run build:directors
npm --prefix web run build:tdtv
node --test supabase\tests\migrations-compatibility.test.mjs supabase\tests\platform-admin-audit.test.mjs supabase\tests\stripe-subscriptions.test.mjs
```

The checks in this phase passed: TypeScript, lint, 26 web test files/117 tests, all three portal builds, and three isolated PGlite test files. Vite emitted existing large-chunk advisories. The migration suite applies the current migration files in timestamp order to a compatible fixture, then verifies selected RLS and function behavior. It is not a real local Supabase service.

Automated browser QA used a local Vite server, local-only fake admin authentication, and intercepted Supabase requests. It captured all 50 page/viewport combinations (ten deep links × 375, 768, 1024, 1440, and 1920 CSS pixel widths): zero horizontal-overflow cases, wrong/missing page titles, low-contrast headings/body copy, or browser page errors. At 375 and 768 pixels, all ten drawer links were visible, selected navigation changed pages, and the drawer closed. This does not verify real Supabase authorization or production data. Screenshots/results are session artifacts, not repository files.

## Manual checks required

1. Use a non-admin account to request `/admin/overview` and confirm the trusted route guard denies access; repeat against direct page URLs.
2. With the authorized admin in an isolated Supabase project, verify channels, tournaments, participants, subscriptions, audit rows, and moderation data are restricted by RLS.
3. Before applying `20261218040000_platform_admin_audit.sql`, confirm the moderation migration and trusted-admin helper are installed. Afterwards verify moderation actions append an audit event and clients cannot insert/update/delete audit rows.
4. Verify unavailable financial, campaign, identity, media-preview, and service-health data remains unavailable and is never represented as zero.
5. Test moderation against a disposable broadcast only. Confirm its broadcast ID, reason, notes, refreshed directory status, and history; do not interrupt a production broadcast.
6. Exercise mobile navigation and dialogs with real browser/service fixtures at 375, 768, 1024, 1440, and 1920 CSS pixel widths; the automated local layout check is not an end-to-end verification.

No Supabase local-stack/staging/production migration, real broadcast interruption, live payment operation, or production deployment has been performed. A Supabase-native migration and authorization run remains required before production.
