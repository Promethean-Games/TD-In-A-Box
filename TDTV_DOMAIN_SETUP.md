# TDTV custom domain setup

## Architecture and current state

### Permanent public event links: deployment dependency

The local implementation adds `/event/<event-id>` and the Pages Function
`web/functions/event/[eventId].js`. It requires an edge-capable host for
initial Open Graph HTML and clean-path refreshes. The currently documented
GitHub Pages deployment is static and cannot execute this function; deploying
the normal GitHub Pages build alone will not enable permanent event URLs.
Moving the apex site to Cloudflare Pages, or routing event paths through an
equivalent edge service, requires a separately approved hosting/DNS decision.

For a Cloudflare Pages deployment, use `web` as the project root, run
`npm run build:tdtv`, and publish `dist-tdtv`. Pages discovers the function
under the root's `functions` directory; its `ASSETS` binding serves the SPA.
Configure `SUPABASE_URL` and `SUPABASE_ANON_KEY` as function environment
variables, in addition to the existing `VITE_SUPABASE_URL` and
`VITE_SUPABASE_ANON_KEY` build variables. Use only a public anon/publishable
key, never a service-role key. Ensure `/event/*` reaches the function and
non-event routes retain the TDTV SPA fallback.

Apply the local `20261224010000_tdtv_event_schedule.sql` and
`20261224020000_public_event_links.sql` migrations in order to an approved
Supabase environment before deploying clients or the function. Test anonymous
scheduled, live, ended, private, cancelled, and moderated event responses,
direct URL refresh, social crawler metadata, and real video on that host.
No migration, hosting configuration, or DNS change is performed by this code.
The anonymous projection does not currently expose STANDARD tournament
standings: no existing explicitly public results projection was found.

The live Pages configuration was re-checked on 2026-12-17 after
`watchtdtv.com` reported a blank page. GitHub's Pages API reports
`watchtdtv.com` as the custom domain on this repository, with the legacy
`gh-pages` branch source and HTTPS enforcement enabled.

The blank page was caused by a deployment-base mismatch: the previously
published root HTML referenced `/TD-In-A-Box/assets/...`, which returned 404
on `watchtdtv.com`. The latest live response now references `/assets/...`, and
both JavaScript and CSS assets returned HTTP 200. GitHub still reports the
legacy `gh-pages` branch as the Pages source, so confirm that the intended
standalone build is what that branch serves. Static HTML initially contains
the TDIAB title; an inline script changes it to the TDTV title and adds TDTV
metadata when executed on the apex domain. This HTTP check does not verify the
browser-rendered viewer or its client-side behavior.

GitHub Pages supports one custom domain per Pages site. The proposed separate
repository `Promethean-Games/watchtdtv` does not currently exist (GitHub
returned 404), so the existing repository's Pages workflow is currently the
available deployment path. To preserve the TDIAB app on its former project
URL, first set up a separate Pages site/repository for TDIAB and change the
deployment arrangement deliberately; serving both applications from the same
custom-domain Pages root is not supported by the current routing/security
design.

The standalone build uses root-relative assets and a root TDTV viewer route,
while the existing build keeps its `/TD-In-A-Box/` base path. Old hash-router
broadcast URLs (`/#/tdtv/channel/<id>` and
`/#/tv-guide/channel/<id>`) remain recognized. The public-site route allowlist
renders only the TV viewer, including for unknown routes, and skips TDIAB
authentication initialization and password-reset gates.

## Required GitHub setup

1. The current GitHub Pages site already has `watchtdtv.com` configured.
   No DNS edits or deployment token are required to correct the asset paths.
2. Review and approve a run of **Actions > Deploy standalone TDTV to GitHub
   Pages**. This publishes the root-relative TDTV build rather than the
   project-base TDIAB app that produced the broken links.
3. In the repository's **Settings > Pages**, confirm `watchtdtv.com` is the
   custom domain and **Enforce HTTPS** remains enabled; the latest Pages API
   check reports it enabled.
4. If migrating to a separate Pages repository in the future, verify the
   domain for the organization, create the repository, and configure its
   `gh-pages` branch before moving the custom domain. The unique GitHub TXT
   challenge must be copied from GitHub settings; do not guess it. DNS
   currently resolves to GitHub Pages, so do not edit records for this
   asset-path correction. The verified records for a future migration are:

   | Type | Host | Value | TTL |
   |---|---|---|---|
   | A | `@` | `185.199.108.153` | 3600 seconds |
   | A | `@` | `185.199.109.153` | 3600 seconds |
   | A | `@` | `185.199.110.153` | 3600 seconds |
   | A | `@` | `185.199.111.153` | 3600 seconds |
   | AAAA (optional) | `@` | `2606:50c0:8000::153` | 3600 seconds |
   | AAAA (optional) | `@` | `2606:50c0:8001::153` | 3600 seconds |
   | AAAA (optional) | `@` | `2606:50c0:8002::153` | 3600 seconds |
   | AAAA (optional) | `@` | `2606:50c0:8003::153` | 3600 seconds |
   | CNAME | `www` | `promethean-games.github.io` | 3600 seconds |

   Add the optional IPv6 records only if the registrar supports them and you
   intend to use IPv6.
   GitHub Pages automatically redirects `www` to the configured apex domain
   when both DNS records are configured. The HTML also redirects HTTP and
   `www` requests to the HTTPS apex while preserving path, query, and hash.

   These are GitHub Pages targets, verified against GitHub's current custom
   domain documentation, not guesses about the registrar. DNS currently
   resolves `watchtdtv.com` to `2.57.91.91` and `www.watchtdtv.com` as a CNAME
   to `watchtdtv.com`. Do not replace the current records until confirming
   what they serve. Preserve unrelated MX, TXT, and other records. Remove or
   replace only conflicting apex web records when authorized to cut over.
   TTL 3600 is GitHub's documented example; use the registrar's nearest
   supported value if it does not offer that exact TTL.

## Runtime configuration, origins, and security

- The standalone workflow consumes `VITE_SUPABASE_URL` and
  `VITE_SUPABASE_ANON_KEY`. `VITE_API_URL` is not currently read by the web
  application. Only the Supabase anon key belongs in a browser build; never
  add a service-role key.
- No director authentication is initialized on the standalone viewing domain.
  Leave the Supabase project Site URL and existing TDIAB callback configuration
  unchanged. If a future feature needs browser auth redirects on TDTV, add
  `https://watchtdtv.com/**` to the Supabase Auth redirect allowlist rather
  than replacing the TDIAB Site URL.
- The existing TURN Edge Function returns
  `Access-Control-Allow-Origin: *`, so it already permits requests from TDTV.
  Supabase Realtime uses its configured websocket endpoint. No server CORS
  policy was changed.
- GitHub Pages does not expose a setting for arbitrary HTTP response security
  headers or response-header CORS policy. HTTPS is supported and must be
  enforced in Pages settings. Do not add a `_headers` file expecting GitHub
  Pages to apply it; use an approved proxy/CDN if custom response headers
  become a requirement.

## Director, administrator and Venue Manager portals

The public viewer and authenticated portals are built as separate applications:

| Host | Purpose | Build target | Access |
|---|---|---|---|
| `watchtdtv.com` | Anonymous TDTV viewing only | `npm run build:tdtv` | Public |
| `app.watchtdtv.com` | Tournament director workflows | `npm run build:directors` | Supabase login; TD accounts may self-register |
| `admin.watchtdtv.com` | Platform administration only | `npm run build:admin` | Exact `info@promethean-games.com` identity with trusted `PLATFORM_ADMIN` role and verification |
| `venue.watchtdtv.com` | Venue Manager workspace | `npm run build:venue` | Active Venue Manager assignment and Venue subscription, or trusted platform administrator |

Cloudflare Pages hosts each portal independently from the existing
`Promethean-Games/TD-In-A-Box` repository. The projects use root-relative
assets and a Pages SPA fallback; `watchtdtv.com` remains on its current
deployment. Configure each Cloudflare Pages project independently with its
own build command and output directory. The Venue project is `tdiab-venue`,
uses root directory `web`, build command `npm run build:venue`, and output
directory `dist-venue`. Its default hostname `tdiab-venue.pages.dev` redirects
to `venue.watchtdtv.com`. The existing DNS CNAME already points
`venue.watchtdtv.com` to `tdiab-venue.pages.dev`; ensure this is the DNS target. The old
workflow that published to
separate GitHub repositories has been replaced with a non-deploying build
validation workflow. See `CLOUDFLARE_DEPLOYMENT_GUIDE.md` for exact settings.

After creating projects named `tdiab-directors`, `tdiab-admin`, and
`tdiab-venue`, first add
their matching custom domains in each Cloudflare Pages project's **Custom
domains** settings. Then configure these DNS records at Hostinger:

| Type | Host | Value | TTL |
|---|---|---|---|
| CNAME | `app` | `tdiab-directors.pages.dev` | Auto (or Hostinger default) |
| CNAME | `admin` | `tdiab-admin.pages.dev` | Auto (or Hostinger default) |
| CNAME | `venue` | `tdiab-venue.pages.dev` | Correct Venue Pages target |

Wait for Cloudflare validation and TLS provisioning. If the Cloudflare
project names differ, use their actual `*.pages.dev` hostnames. No DNS was
changed. Keep existing apex, `www`, MX, TXT and unrelated records unchanged.

For TD signup, the database migration adds a case-insensitive unique username
to `profiles`, provisions self-registered director accounts as Basic-tier TDs,
and prevents users from modifying their own role, tier, status, verification,
venue assignment or permissions. Supabase Auth email confirmation must be
enabled. Add `https://app.watchtdtv.com/` to the Supabase Auth redirect URL
allowlist; do not replace the existing Site URL. The signup link returns to
the director portal root. Usernames are unique profile handles; the email
address remains the Supabase sign-in identifier.

Add `https://admin.watchtdtv.com/` to the Supabase Auth redirect URL allowlist
as well.

Add `https://venue.watchtdtv.com/` to the same allowlist. Venue access uses the
existing Supabase account and trusted manager role; the Venue portal does not
provide self-signup or a separate authentication system.

The admin portal has no self-signup. The existing `info@promethean-games.com`
Supabase account must exist before applying
`supabase/migrations/20261217030000_provision_platform_admin.sql`. This
migration provisions its trusted `PLATFORM_ADMIN` app role and active,
verified profile, and enables the matching admin configuration. Apply
`supabase/migrations/20261217020000_trusted_admin_rls.sql` first; it enforces
active, verified administrator access through server-side RLS. The client
route guard is not the authorization boundary.

## Central broadcast directory status

The repository now includes
`supabase/migrations/20261216010000_tdtv_persistent_broadcasts.sql` and
client integration for a persistent Supabase-backed broadcast directory.
Director publication/schedule actions use owner-checked RPCs; the public
viewer reads only the server directory, and local publication storage is
retained only as a compatibility cache for the TDIAB app. The public projection
does not include owner IDs, tournament IDs, bracket/player data, camera URLs,
stream keys or authentication tokens.

The migration has **not** been applied to a database and no cross-device
database test has been performed. Apply and validate it in an isolated
Supabase project before deployment. Until that is done, a visitor to
`watchtdtv.com` cannot discover a director's listing through the new directory.
See `TDTV_INFRASTRUCTURE_AUDIT.md` for API, security, lifecycle, video delivery
and verification details.

The directory synchronizes broadcast metadata, not video. The existing
WebRTC relay still requires a connected director host and creates peer
connections for viewers; separate-device video delivery and TURN capacity
remain unverified. No new paid service or infrastructure was introduced.

## Verification checklist

After manual setup and a deliberate deployment:

1. Confirm `https://watchtdtv.com/` loads the TDTV viewer directly and has the
   TDTV title, canonical URL, Open Graph metadata, and TDTV favicon.
2. Confirm `http://watchtdtv.com/` and `https://www.watchtdtv.com/` redirect to
   the HTTPS apex without a loop, preserving the URL hash.
3. Open and refresh the root page and
   `https://watchtdtv.com/#/tdtv/channel/<channel-id>`; confirm the viewer and
   selected channel route resolve.
4. At desktop, tablet, and phone widths, inspect the existing responsive
   viewer, schedule, video controls, and ad rail.
5. Try hash routes such as `#/admin`, `#/account`, `#/tournaments`, and
   `#/tournament/new`; each must remain on the viewer and expose no management
   or account controls.
6. Verify real broadcast discovery from a separate browser/device only after
   backend publication synchronization is implemented. Until then this
   check is expected to fail for independently stored local data.
7. Check DNS with `Resolve-DnsName watchtdtv.com` and
   `Resolve-DnsName www.watchtdtv.com`; check HTTPS and redirects in a browser.
   Wait for DNS propagation and certificate provisioning if necessary.
8. For both portal sites, verify that anonymous users are sent to login, TD
   sign-up requires a unique username/email/password and confirmation, and only
   the trusted `info@promethean-games.com` administrator session reaches the
   Admin Console.

## Local implementation checks

The standalone root build completed after the asset-path diagnosis. Director
and Admin root builds now emit `index.html`, CSS and JavaScript under `assets/`,
plus a Cloudflare Pages `_redirects` SPA fallback. Their Cloudflare deployment
and Supabase migrations have not been run. Tests and local builds do not prove
hosted authentication, email confirmation, or database authorization.

## Rollback

1. Roll back a director or admin portal independently using that Cloudflare
   Pages project's deployment history; do not change the other portal.
2. Do not remove the existing `watchtdtv.com` domain or change its DNS as a
   portal rollback. If changing the hosting architecture, review the current
   apex Pages deployment and all DNS settings first, and preserve unrelated
   records.

## Remaining manual steps

Create two Cloudflare Pages projects from this repository and configure their
independent production build settings. Add the public Supabase URL and anon
key to each Pages production environment; do not add service-role or relay
credentials. Configure the custom domains and `app` and `admin` CNAMEs at
Hostinger; no DNS was changed here. Configure the Supabase Auth redirect
allowlist, apply and validate the profile and trusted-admin RLS migrations,
and provision the trusted admin account's server metadata/profile. Verify all
three sites over HTTPS after propagation. See
`CLOUDFLARE_DEPLOYMENT_GUIDE.md` for exact values.
The current apex Pages source must still be confirmed as serving the intended
standalone viewer. The latest HTTP check confirms root-relative JS/CSS assets
are served, but does not validate browser rendering or viewer functionality.
The Supabase-backed public broadcast directory remains a separate production
readiness requirement.

## Provider references

- [Cloudflare Pages Git integration](https://developers.cloudflare.com/pages/get-started/git-integration/)
- [Cloudflare Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)
