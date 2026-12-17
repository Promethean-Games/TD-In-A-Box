# TDTV custom domain setup

## Architecture and current state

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

- The standalone workflow consumes the existing public build secrets:
  `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_API_URL`. Only the
  Supabase anon key belongs in a browser build; never add a service-role key.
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

## Director and administrator portals

The public viewer and authenticated portals are built as separate applications:

| Host | Purpose | Build target | Access |
|---|---|---|---|
| `watchtdtv.com` | Anonymous TDTV viewing only | `npm run build:tdtv` | Public |
| `app.watchtdtv.com` | Tournament director workflows | `npm run build:directors` | Supabase login; TD accounts may self-register |
| `admin.watchtdtv.com` | Platform administration only | `npm run build:admin` | Exact `info@promethean-games.com` identity with trusted `PLATFORM_ADMIN` role and verification |

GitHub Pages assigns one custom domain to one Pages site. The app and admin
targets therefore require two additional Pages repositories:
`Promethean-Games/tdiab-directors` and `Promethean-Games/tdiab-admin`.
`.github/workflows/deploy-director-portals.yml` builds both artifacts on manual
dispatch. Set `publish=true` only after both repositories exist and their
`gh-pages` Pages sources are configured. Add Actions secrets
`DIRECTORS_PAGES_TOKEN` and `ADMIN_PAGES_TOKEN`, each narrowly scoped to its
respective target repository with Contents read/write access. The workflow is
not run or deployed by this change.

Configure these DNS records after their matching GitHub Pages sites list the
custom domains:

| Type | Host | Value | TTL |
|---|---|---|---|
| CNAME | `app` | `Promethean-Games.github.io` | 3600 seconds |
| CNAME | `admin` | `Promethean-Games.github.io` | 3600 seconds |

Do not edit DNS as part of this code change. At each target repository, set
the custom domain to the matching subdomain and enable HTTPS after GitHub
provisions certificates. Keep existing apex, `www`, MX, TXT and unrelated
records unchanged.

For TD signup, the database migration adds a case-insensitive unique username
to `profiles`, provisions self-registered director accounts as Basic-tier TDs,
and prevents users from modifying their own role, tier, status, verification,
venue assignment or permissions. Supabase Auth email confirmation must be
enabled. Add `https://app.watchtdtv.com/` to the Supabase Auth redirect URL
allowlist; do not replace the existing Site URL. The signup link returns to
the director portal root. Usernames are unique profile handles; the email
address remains the Supabase sign-in identifier.

The admin portal has no self-signup. The existing `info@promethean-games.com`
Supabase account must have a trusted `PLATFORM_ADMIN` app role and verified
profile provisioned through Supabase's authorized admin process. The portal
also checks the authenticated server session; the email string alone does not
grant administrator access.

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
with the appropriate `CNAME` at each output root. Their deployment workflow
and the TD profile migration have not been run against the hosting provider or
database. Tests and local builds do not prove hosted authentication, email
confirmation, or database authorization.

## Rollback

1. Revert the Pages workflow artifact selection to the previous deployment
   only if the previous page is known to be functional; that version currently
   produces broken root asset URLs on the custom domain.
2. Do not remove the custom domain or alter DNS as a rollback for an asset-path
   issue. If changing the domain-hosting architecture, first record and review
   all DNS and Pages settings and preserve unrelated records.

## Remaining manual steps

Create the two target repositories and configure their Pages `gh-pages`
sources, add the scoped `DIRECTORS_PAGES_TOKEN` and `ADMIN_PAGES_TOKEN`
secrets, and configure the public build secrets `VITE_SUPABASE_URL`,
`VITE_SUPABASE_ANON_KEY`, and `VITE_API_URL` in the source repository's Actions
settings. The current repository secret listing was empty when checked, so
these values are not confirmed as configured. Run the portal workflow with
`publish=true` only after review.
Then set each repository's matching custom domain and add the `app` and
`admin` CNAMEs at the registrar; no DNS was changed here. Configure the
Supabase Auth redirect allowlist and email confirmation, apply and validate
the new profile migration, and provision the trusted admin account's server
metadata/profile. Verify all three sites over HTTPS after propagation.
The current apex Pages source must still be confirmed as serving the intended
standalone viewer. The latest HTTP check confirms root-relative JS/CSS assets
are served, but does not validate browser rendering or viewer functionality.
The Supabase-backed public broadcast directory remains a separate production
readiness requirement.

## Provider references

- [GitHub Pages custom domains and DNS records](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site)
- [Verifying a custom domain for GitHub Pages](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/verifying-your-custom-domain-for-github-pages)
