# Isolated staging and administrator setup

The isolated Supabase project `waaztkmnfqwogxwntbbk` has been provisioned:
all 39 generated migrations, the private staging marker, and synthetic admin,
director and viewer accounts are present. `viewer-signup`, `invite-director`
and `admin-director-password-reset` have been deployed there. The three Pages
origins below are proposed, not verified or deployed. Never target production
`krzzosdfqsnanaffrbps`. Secure signaling and exclusive host leases are **not
implemented**; do not use staging to claim those protections work.

## Trust and prerequisites

- A project owner must independently verify the staging and production project
  references in their respective Supabase dashboards. They must be distinct.
  The scripts compare the supplied references; they cannot establish whether an
  operator has supplied the real production reference. Never substitute a
  guessed or placeholder production reference for an actual operation.
- The administrator must have trusted PostgreSQL database-owner access,
  `psql`, Node.js, the Supabase CLI, a verified TLS root certificate, and
  network access to the direct `db.<staging-ref>.supabase.co:5432` endpoint.
  The database password stays in `PGPASSWORD`, never in a committed file or
  command-line URL. Use a provider-verified root certificate, not an
  unverified certificate downloaded from the target connection.
- `staging-admin.mjs` restricts the connection to the staging reference's direct
  hostname with `sslmode=verify-full`, rejects equal references, and requires a
  private database marker. The marker can only be initialized before any
  administrator config or assignment exists. These safeguards cannot protect
  against a privileged operator deliberately misidentifying both projects.
- `platform_admin_assignments` is not writable through client roles. The
  staging marker and provisioning scripts require privileged database access;
  there is no self-promotion RPC and no first-user promotion. Provisioning is
  repeatable for the same confirmed, active user UUID.

## Fresh staging database: compatibility plan

**Never use the following generated history on production or on a database
with existing TDIAB schema or migration history.** `supabase\schema.sql` is the
core baseline; `supabase\bootstrap_tdiab_tdtv.sql` and
`supabase\verify_bootstrap.sql` are historical production-specific scripts and
must not be used for fresh staging. Do not run both the bootstrap and the
individual migrations.

The original `20261217030000_provision_platform_admin.sql` must remain
unchanged for existing production installations. For a fresh staging project
only, `staging\prepare-migrations.mjs` makes a separate migration history with
the same version and an alternative staging step that removes the inert
historical email configuration instead of provisioning a production account.
No administrator is assigned by this step. The new final migration introduces
user-ID assignments and backfills only the account actually authorized under
the previous production rules.

1. In the Supabase dashboard, create and independently verify the empty staging
   project and its project reference. Do not copy production data or secrets.
   Wait until the database is ready.
2. From the repository root, run `node staging\prepare-migrations.mjs`. It
   writes only `staging\generated\supabase`; it refuses to overwrite an existing
   generated directory. Inspect the generated core, the substituted
   `20261217030000` file, and the final migration before proceeding.
3. Use the Supabase CLI with its `--workdir staging\generated` and `--db-url`
   options to apply that generated history to the **verified empty staging
   database only**. Use a direct staging hostname, TLS verification, and
   `PGPASSWORD` rather than putting the database password in the URI. For
   example, after setting the verified staging reference, production reference,
   password and provider root certificate as described below:

   ```powershell
   $env:PGSSLMODE = 'verify-full'
   $databaseUrl = "postgresql://postgres@db.$($env:STAGING_SUPABASE_PROJECT_REF).supabase.co:5432/postgres?sslmode=verify-full"
   supabase db push --workdir staging\generated --db-url $databaseUrl
   ```

   Confirm the CLI displays the staging hostname and the exact list below
   before approving. Verify its installed version's options and password/TLS handling.
   Stop if the target or existing migration history is uncertain.
4. Confirm the staging migration history has all versions below and contains
   zero `platform_admin_assignments` rows. The generated `20261217030000`
   version is a **staging-specific compatibility step**, not the original
   production SQL. Do not later run the original version on this project.

### Exact order

The generated history contains `20261215000000_core_schema.sql` followed by:

```text
20261216000000_tdtv_persistent_comments.sql
20261216010000_tdtv_persistent_broadcasts.sql
20261217010000_td_portal_profiles.sql
20261217020000_trusted_admin_rls.sql
20261217030000_provision_platform_admin.sql  [staging substitute]
20261218010000_tdtv_broadcast_moderation.sql
20261218020000_venue_capacity_limits.sql
20261218030000_stripe_subscriptions.sql
20261218040000_platform_admin_audit.sql
20261218050000_director_onboarding.sql
20261218060000_conversion_analytics.sql
20261218070000_director_entitlement_enforcement.sql
20261218080000_platform_broadcast_overlays.sql
20261218090000_admin_director_accounts.sql
20261218100000_director_complimentary_tiers.sql
20261218110000_shared_tournament_snapshots.sql
20261219120000_toc_seasons.sql
20261219130000_tdtv_channel_reuse.sql
20261219140000_tdtv_broadcast_handoff.sql
20261219150000_tournament_camera_presence.sql
20261219160000_viewer_profiles.sql
20261219170000_td_broadcast_logos.sql
20261219180000_admin_broadcast_assignment.sql
20261220070000_tdtv_public_bracket.sql
20261220110000_tdtv_live_comments.sql
20261220120000_tdtv_viewer_presence.sql
20261221010000_player_accounts.sql
20261221020000_tdtv_lobby_and_completed_tournaments.sql
20261221030000_tdtv_completed_end_screen.sql
20261221040000_player_dashboard.sql
20261223010000_tdtv_live_camera_availability.sql
20261223020000_standalone_matches.sql
20261223030000_standalone_match_listing.sql
20261223040000_standalone_broadcast_initiation.sql
20261223050000_standalone_tournament_snapshots.sql
20261224010000_tdtv_event_schedule.sql
20261224020000_public_event_links.sql
20261224030000_environment_platform_admins.sql
```

For an existing production database, use the original migration history, not
the generated one. Apply pending migrations in order, including both public
event projection migrations before `20261224030000`. The new migration aborts
if their definitions differ from the expected versions. Before any eventual
production rollout, independently verify its existing admin assignment,
backups, migration history, and rollback plan. No production operation has
been performed.

## Synthetic administrator provisioning

Dashboard tasks: create a synthetic staging Auth user and confirm its email;
record its **staging Auth UUID**, not an email or production identity. Verify
that its generated profile exists and is active. The email in
`staging\fixtures.json` is a label, not a deliverable mailbox or credential.

In the same PowerShell session, with independently verified real references:

```powershell
$env:STAGING_SUPABASE_PROJECT_REF = '<verified-staging-project-ref>'
$env:PRODUCTION_SUPABASE_PROJECT_REF = '<verified-production-project-ref>'
$env:PGSSLROOTCERT = '<absolute-path-to-verified-supabase-ca-certificate>'
$env:PGPASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'Staging database password' -AsSecureString)).Password
$env:STAGING_ADMIN_USER_ID = '<confirmed-staging-auth-user-uuid>'
node staging\staging-admin.mjs mark
node staging\staging-admin.mjs provision
Remove-Item Env:\PGPASSWORD
```

Run `mark` once, after migrations and before any assignments or config rows
exist. It creates a private marker bound to the staging project reference.
`provision` verifies that marker, the references, the existing confirmed Auth
user, and the active profile before atomically updating the private assignment,
existing administrator configuration, profile, and server-managed Auth
metadata. It can be repeated to repair the same assignment. Never run either
command with production credentials or against a pooled/shared endpoint.

Sign out and back in to refresh the synthetic administrator's token. Verify
the admin portal can open tournament and channel management, directories,
moderation, emergency termination, and audit records. Verify an ordinary
director and anonymous session are denied. Invoke the
`is_platform_admin_user` RPC with the synthetic user's authenticated JWT and
confirm it returns true; invoke it with a director's JWT and confirm false.
An anonymous call must be denied. Do not test by granting a role through
client metadata or the SQL editor.

## Pages dashboard configuration

The following are proposed names and origins; verify that Cloudflare assigns
them to the intended projects. Do not connect or change existing production
projects. Set the root directory to `web` for all three and use Node 20 or
newer. Link a branch containing these local changes before building.

| Project | Expected origin | Build command | Output directory (relative to `web`) |
| --- | --- | --- | --- |
| `tdiab-directors-staging` | `https://tdiab-directors-staging.pages.dev` | `npm run build:staging -- directors` | `dist-staging/directors` |
| `tdiab-admin-staging` | `https://tdiab-admin-staging.pages.dev` | `npm run build:staging -- admin` | `dist-staging/admin` |
| `tdtv-staging` | `https://tdtv-staging.pages.dev` | `npm run build:staging -- tdtv` | `dist-staging/tdtv` |

Set these variables in **each project's build environment**, for the Cloudflare
environment (production or preview) being deployed:

```text
STAGING_SUPABASE_URL=https://waaztkmnfqwogxwntbbk.supabase.co
STAGING_SUPABASE_PROJECT_REF=waaztkmnfqwogxwntbbk
PRODUCTION_SUPABASE_PROJECT_REF=krzzosdfqsnanaffrbps
STAGING_SUPABASE_ANON_KEY=<public anon or publishable key from staging only>
STAGING_TDTV_ORIGIN=https://tdtv-staging.pages.dev
STAGING_DIRECTOR_ORIGIN=https://tdiab-directors-staging.pages.dev
STAGING_ADMIN_ORIGIN=https://tdiab-admin-staging.pages.dev
```

Use the staging project's public key, never its service-role key. If Cloudflare
assigns different origins, update all three origins consistently and update the
director Edge Function redirects and Auth URLs before sending links. The
builds deliberately reject missing configuration and production Supabase
targeting; they do not prove a publishable key belongs to staging.

The `web\functions\event\[eventId].js` Pages Function must be discovered from
the `web` root. For TDTV, also configure these **runtime** variables in the
same Cloudflare environment:

```text
APP_ENV=staging
SUPABASE_URL=https://waaztkmnfqwogxwntbbk.supabase.co
SUPABASE_ANON_KEY=<same staging public key>
STAGING_SUPABASE_ANON_KEY=<same staging public key>
STAGING_SUPABASE_PROJECT_REF=waaztkmnfqwogxwntbbk
PRODUCTION_SUPABASE_PROJECT_REF=krzzosdfqsnanaffrbps
EVENT_PUBLIC_ORIGIN=https://tdtv-staging.pages.dev
```

Pages supplies `ASSETS`; do not create a service-role binding. The Function
must run for `/event/<id>` before the static SPA fallback. Verify the initial
HTML contains event-specific Open Graph tags on a public synthetic event,
including on refresh and a branch preview. The canonical URL uses the stable
`EVENT_PUBLIC_ORIGIN`, not the branch-preview hostname. These Pages projects
have not yet been created or tested on Cloudflare. Cloudflare Functions may be
subject to plan limits; do not upgrade or create paid resources.

## Staging Auth and synthetic access

In the **staging** Supabase dashboard, Auth > URL Configuration, after confirming
the actual Pages origins, set Site URL to
`https://tdiab-directors-staging.pages.dev/`. Add these exact redirect URLs:

```text
https://tdiab-directors-staging.pages.dev/
https://tdiab-directors-staging.pages.dev/password-reset
https://tdiab-admin-staging.pages.dev/
https://tdtv-staging.pages.dev/
```

Add specific branch-preview URLs only when needed, scoped to the corresponding
staging project. Supabase falls back to the Site URL if a redirect is not
allowlisted, so never use a production Site URL or production allowlist. Check
the invitation/recovery email templates preserve the intended redirect, and
configure a staging email provider before using real deliverable synthetic
addresses. Existing `example.invalid` accounts cannot receive email.

The deployed staging function configuration is `APP_ENV=staging`,
`DIRECTOR_INVITE_REDIRECT_URL=https://tdiab-directors-staging.pages.dev/`,
and `DIRECTOR_PASSWORD_RESET_REDIRECT_URL=https://tdiab-directors-staging.pages.dev/password-reset`.
These proposed URLs must be corrected if the actual project origin differs.
No player portal is included in the three proposed projects. A separate
staging player deployment and its actual invitation landing route must be
verified before setting `PLAYER_INVITE_REDIRECT_URL`, adding it to the Auth
allowlist, and deploying `player-registration`. Do not point it to production
or assume the director or viewer portal implements that flow.

To reset the **existing** synthetic accounts without email, authenticate the
Supabase CLI as an operator with staging administrative access, then run each
command from the repository root in an interactive PowerShell window:

```powershell
.\staging\reset-synthetic-password.ps1 -Account admin
.\staging\reset-synthetic-password.ps1 -Account director
.\staging\reset-synthetic-password.ps1 -Account viewer
```

Each command verifies the staging project and existing account UUID/email,
prompts twice without echo, and updates only that account. The service key is
retrieved into process memory and is not saved. Do not transcribe passwords,
enable command/session recording, or share credentials. Sign in with
`admin@staging.example.invalid`, `director@staging.example.invalid`, and
`viewer@staging.example.invalid`, respectively. The reset script has not been
run interactively; the owner must execute it.

## Deferred services and verification

Deploy `turn-ice` only after configuring isolated `CLOUDFLARE_TURN_KEY_ID`
and `CLOUDFLARE_API_TOKEN` on staging. Do not embed these in browser or Android
builds. All Stripe functions, including `admin-reconcile-director`,
`admin-revenue`, `subscription-pricing`, checkout, portal, reconciliation,
and webhook, remain deferred until isolated test credentials and prices exist.
Set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRO_PLUS_PRICE_ID`,
`STRIPE_VENUE_PRICE_ID`, and optional `STRIPE_CHECKOUT_ENABLED` only for
staging; set explicit `STRIPE_CHECKOUT_SUCCESS_URL`,
`STRIPE_CHECKOUT_CANCEL_URL`, and `STRIPE_PORTAL_RETURN_URL` to verified
staging director URLs before deployment. Use Stripe test mode only. Server
functions receive `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from Supabase.

Before any later remote write, independently verify the project listing and
use `--project-ref waaztkmnfqwogxwntbbk`. Confirm redirects and Auth settings,
test the synthetic logins and roles, verify staging Storage and Realtime, then
run the opt-in staging Realtime probe and real WebRTC tests. Android staging
requires explicit `TDIAB_ENVIRONMENT=staging`, both project refs,
`STAGING_SUPABASE_URL`, and `STAGING_SUPABASE_ANON_KEY`; verify each device
connects only to staging. `npm run check:staging` remains deliberately blocked
because host signaling is public and exclusive ownership is absent. PGlite
regressions are not real concurrent PostgreSQL, Realtime authorization, or
multi-device WebRTC verification.
