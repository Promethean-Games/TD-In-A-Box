# Cloudflare Pages deployment guide

This repository builds three independent Cloudflare Pages portals from the
same source tree. The existing `watchtdtv.com` deployment is unchanged.
Repository changes do not modify DNS, Cloudflare, Supabase, or production
settings.

## Cloudflare project configuration

Create three Pages projects using Git integration with this repository:

| Setting | Director portal | Admin portal | Venue Manager portal |
|---|---|---|---|
| Cloudflare Pages project name | `tdiab-directors` | `tdiab-admin` | `tdiab-venue` |
| GitHub repository | `Promethean-Games/TD-In-A-Box` | `Promethean-Games/TD-In-A-Box` | `Promethean-Games/TD-In-A-Box` |
| Production branch | `main` | `main` | `main` |
| Root directory | `web` | `web` | `web` |
| Framework preset | `None` | `None` | `None` |
| Build command | `npm run build:directors` | `npm run build:admin` | `npm run build:venue` |
| Build output directory | `dist-directors` | `dist-admin` | `dist-venue` |
| Dependency installation | Automatic from `web/package-lock.json` | Automatic from `web/package-lock.json` | Automatic from `web/package-lock.json` |
| Node.js version | `20` | `20` | `20` |
| Custom domain | `app.watchtdtv.com` | `admin.watchtdtv.com` | `venue.watchtdtv.com` |
| Pages hostname | `<project>.pages.dev` | `<project>.pages.dev` | `tdiab-venue.pages.dev` |

Set `NODE_VERSION=20` in each project's production environment. Configure each
Pages project independently; its build target and output directory must match
the table. The build scripts use `/` as the asset base and emit an `_redirects`
SPA fallback. The existing TDTV and GitHub Pages builds retain their
hash-based URLs, while the dedicated portals use browser-path routing. Direct
navigation and refreshes on paths such as
`https://app.watchtdtv.com/login`,
`https://app.watchtdtv.com/tournament/<id>`,
`https://admin.watchtdtv.com/admin`, and
`https://venue.watchtdtv.com/venue/events` serve the app shell and resolve the
requested route. `tdiab-venue.pages.dev` permanently redirects to
`venue.watchtdtv.com`, preserving the path and query string. The redirect is
host-specific and does not redirect requests on the custom domain. The project
pins Vite 6.4.6, satisfying Cloudflare's
automatic Vite configuration requirement of Vite 6.0.0 or newer.

The GitHub workflow `.github/workflows/validate-cloudflare-portals.yml` only
builds all three artifacts to validate changes. It does not publish to
Cloudflare. Cloudflare Pages Git integration performs production builds and
deploys each project independently.

## Build environment variables

Configure these production variables in **all three** Pages projects:

| Variable | Value | Exposure |
|---|---|---|
| `VITE_SUPABASE_URL` | The existing Supabase project URL, e.g. `https://<project-ref>.supabase.co` | Public frontend configuration |
| `VITE_SUPABASE_ANON_KEY` | The Supabase publishable/anon key for that project | Public browser key; database access must be protected by RLS |
| `NODE_VERSION` | `20` | Build/runtime tool selection, not a credential |

Use the same existing Supabase project and public key for all three portals. Do not
put a service-role key, Cloudflare API token, TURN API token, database
password, or other privileged credential in a `VITE_*` variable or any Pages
build environment. Vite embeds `VITE_*` values into browser assets. The portal
build script rejects `VITE_*` variable names that look like credentials.

`VITE_API_URL` is not read by the current web application and is not required.
`VITE_PLATFORM_ADMIN_EMAIL` is set by the admin build to the existing
`info@promethean-games.com` administrator identity; it is a public identifier,
not an authorization secret. Do not configure `VITE_TURN_USERNAME` or
`VITE_TURN_CREDENTIAL`. Cloudflare TURN API secrets belong only in the
existing server-side Supabase Edge Function environment. Public builds may
use the existing STUN fallback if no client TURN settings are supplied.

## Supabase Auth and backend configuration

In Supabase **Authentication > URL Configuration**, add these exact redirect
URLs to the existing allowlist:

- `https://app.watchtdtv.com/`
- `https://admin.watchtdtv.com/`
- `https://venue.watchtdtv.com/`

Add localhost redirect URLs only to a development/test Supabase project if
needed. Keep the existing Supabase Site URL and `watchtdtv.com` redirects;
these portals must not replace the TDTV viewer's current settings. The Admin
portal has no signup path.

Before deploying the portal code, apply and validate these migrations to the
intended Supabase project:

- For a fresh project, prefer the complete transactional
  `supabase/bootstrap_tdiab_tdtv.sql`, then run
  `supabase/verify_bootstrap.sql`.
- `20261217010000_td_portal_profiles.sql` — director usernames and signup
  provisioning.
- `20261217020000_trusted_admin_rls.sql` — active trusted admin checks and
  server-enforced RLS policies.
- `20261217030000_provision_platform_admin.sql` — provisions the existing
  `info@promethean-games.com` Supabase Auth account with the trusted
  `PLATFORM_ADMIN` role, active status, verified profile, and active admin
  configuration. It requires exactly one matching Auth account with
  `email_confirmed_at` set and fails explicitly otherwise. The trusted-admin
  RLS check also requires confirmed email ownership.
- `20261219180000_admin_broadcast_assignment.sql` — enables trusted-admin
  channel assignment for scheduled or standby TDTV broadcasts. Deploy the
  updated admin and director portals together after applying this migration;
  the director portal must honor administrator-assigned channels.
- `20261227010000_venue_manager_portal.sql` — adds server-validated Venue
  portal listings, manager-owned profile updates and event history, and
  enforces active Venue subscriptions for Venue Manager tournament and
  broadcast entitlements.

The migration updates trusted Supabase `app_metadata` and the matching profile;
it never grants privileges through editable user metadata. The RLS helper
also requires the active `platform_admin_config` row. The client route guard
is not the security boundary: database RLS is. After applying it, sign out and
back in as the admin to refresh the session claims before testing the portal.

The portals call Supabase Auth, PostgREST, and Realtime directly using the
public anon key. Continue enforcing table access with Supabase RLS and keep
service-role operations server-side. The existing `turn-ice` Edge Function
currently returns `Access-Control-Allow-Origin: *` and does not use
credentialed CORS. That wildcard already permits the new browser origins; no
additional CORS setting is required for the existing Supabase-backed portal
requests. If the relay's CORS policy is tightened later, allow
`https://watchtdtv.com`, `https://app.watchtdtv.com`,
`https://admin.watchtdtv.com`, and `https://venue.watchtdtv.com` (plus explicit
development origins only where needed). CORS is not authorization and must
not replace authentication or RLS.

The Venue portal uses the existing `VENUE_ADMIN` role, `venue_ids` assignment,
and `VENUE` subscription. Server-side access checks require an active venue
membership and an active or trialing Venue subscription; the route guard is
only a UX layer. Venue Managers can edit events they own and view
venue-assigned history from other managers as read-only. Platform
administrators require a trusted active admin session and have read-only Venue
portal access.

### Troubleshooting a director returned to sign-in

A successful Supabase password sign-in does not by itself grant director
portal access. The portal requires an active `TD`, `VENUE_ADMIN`, or
authorized platform-admin role in the authenticated user's trusted
`app_metadata`; self-editable user metadata is not sufficient.

On 2026-12-17, the deployed director portal's Supabase Auth settings endpoint
was reachable and reported email sign-in enabled, but its REST API returned
`PGRST205` for `public.profiles`. This means that table was not available in
the REST schema cache; it does not by itself establish whether the table is
absent, unexposed, or inaccessible. An administrator must first confirm that
the portal's public Supabase URL refers to the intended project, then inspect
the database schema, exposed schemas, grants, RLS, and migration history in
that project. Do not expose private profile rows merely to eliminate the
error. Restore the required schema and apply the portal profile migration
through the project's normal reviewed migration process, using an isolated
environment first.

The signup trigger only provisions accounts created after it is installed;
applying the migration does not repair earlier accounts. Once the intended
project and account identity are confirmed, an authorized administrator
must provision the existing account's profile and trusted `app_metadata`
with the intended active TD role and Basic tier, without granting paid or
administrator privileges. Verify sign-in and database authorization with an
isolated test account before retrying the affected account. Never place
service-role credentials in the frontend.

## Cloudflare custom domains and Hostinger DNS

For each project, open **Workers & Pages > project > Custom domains > Set up a
custom domain** and add its custom domain. The Venue DNS CNAME is already
configured; do not edit or replace it. Register any other custom domain in
Cloudflare before adding its matching DNS-only CNAME in Hostinger. Do not
change the apex or `www` records used by the existing TDTV deployment.

| Type | Host | Points to | TTL |
|---|---|---|---|
| CNAME | `app` | `tdiab-directors.pages.dev` | Auto (or Hostinger default) |
| CNAME | `admin` | `tdiab-admin.pages.dev` | Auto (or Hostinger default) |
| CNAME | `venue` | `tdiab-venue.pages.dev` | Set this target in DNS |

The `tdiab-venue.pages.dev` hostname is the responding Venue Pages deployment.
Set the `venue.watchtdtv.com` CNAME target to this hostname. If Cloudflare requires different
globally unique project names for the other portals, use the exact
`<assigned-project>.pages.dev` hostname shown in that project's dashboard as
the CNAME target. Complete Cloudflare's domain validation and TLS certificate
provisioning before testing the Venue Pages-hostname redirect. Do not point
the director or admin hostname to the apex, `watchtdtv.com`, or another portal.

## Deployment verification

1. Confirm the latest `main` build is successful independently in all three Pages
   projects and that each uses its correct build/output settings.
2. Confirm the domains resolve to their matching Pages projects and Cloudflare
   reports HTTPS/TLS active.
3. Open `https://app.watchtdtv.com/`, `https://admin.watchtdtv.com/`, and
   `https://venue.watchtdtv.com/`; verify root-relative `/assets/...` files
   load successfully.
4. Open and refresh direct routes such as
   `https://app.watchtdtv.com/login`,
   `https://app.watchtdtv.com/tournament/<id>`,
   `https://admin.watchtdtv.com/admin`, and
   `https://venue.watchtdtv.com/venue/events`; verify no 404 or asset-path
   errors.
5. Verify an anonymous user is directed to sign-in for protected routes, a
   self-registered director receives only the Basic TD role, the admin portal
   admits only the provisioned trusted administrator, and the Venue portal
   admits only active Venue Managers with active Venue subscriptions or
   trusted platform administrators.
6. With Supabase logs or isolated test accounts, verify non-admin users cannot
   access admin-only rows or perform admin writes even if they bypass the UI.
7. Verify signup confirmation links return to `app.watchtdtv.com`, and check
   Auth, Realtime, and the existing broadcast relay from each portal origin.
8. Verify `https://tdiab-venue.pages.dev/venue/events?status=active` redirects
   to the same path and query on `https://venue.watchtdtv.com/`.
9. Recheck `https://watchtdtv.com/` and its broadcast deep links to confirm
   that the existing TDTV deployment was not affected.

## Rollback

Use each Cloudflare Pages project's deployment history to roll back only the
affected portal to its last known-good deployment. Remove or change only that
portal's matching custom domain if necessary. Do not change
`watchtdtv.com`, its apex/`www` DNS records, or the other portal as part of a
portal rollback. Database migrations should be rolled back only with a reviewed
database-specific plan; do not drop profile or authorization data as an
automatic application rollback.

## Not yet completed

The repository does not configure Cloudflare Pages projects or Supabase.
Apply `supabase/migrations/20261227010000_venue_manager_portal.sql` to the
intended Supabase project and add the Venue Auth redirect URL before using the
portal. Configure the `venue.watchtdtv.com` CNAME to `tdiab-venue.pages.dev`.
Confirm that the `tdiab-venue` Pages project has the custom domain
and required production environment variables. Local builds verify packaging
only; they do not prove hosted authentication, RLS behavior, DNS, TLS, or relay
connectivity.

## Provider references

- [Cloudflare Pages build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)
- [Cloudflare Pages custom domains and CNAME records](https://developers.cloudflare.com/pages/configuration/custom-domains/)
