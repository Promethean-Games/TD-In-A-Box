# TDTV custom domain setup

## Architecture and current state

The existing web app is published at
`https://promethean-games.github.io/TD-In-A-Box/`; this repository contains a
`deploy-pages.yml` Actions workflow. At inspection time, the GitHub Pages API
reported the legacy `gh-pages` branch source, no custom domain, and HTTPS
enforcement enabled.

GitHub Pages supports one custom domain for a Pages site. Assigning
`watchtdtv.com` to this repository would make the existing TDIAB deployment
use that domain too, conflicting with the requirement to preserve TDIAB's
existing domain routing. The implementation therefore builds a separate,
TDTV-only site from this same codebase. It does not duplicate application
source or modify the existing deployment.

The recommended destination is a separate public repository,
`Promethean-Games/watchtdtv`, published through GitHub Pages. The new
`deploy-watchtdtv.yml` workflow is manual-only. It builds and uploads the
standalone output by default; publishing occurs only when the workflow is
manually dispatched with `publish=true`. No repository, DNS, Pages settings,
or production deployment was changed as part of this work.

The standalone build uses root-relative assets and a root TDTV viewer route,
while the existing build keeps its `/TD-In-A-Box/` base path. Old hash-router
broadcast URLs (`/#/tdtv/channel/<id>` and
`/#/tv-guide/channel/<id>`) remain recognized. The public-site route allowlist
renders only the TV viewer, including for unknown routes, and skips TDIAB
authentication initialization and password-reset gates.

## Required GitHub setup

1. Verify `watchtdtv.com` for the `Promethean-Games` organization in GitHub
   organization settings before adding it to a Pages site. GitHub generates a
   unique TXT challenge; add that exact value at the registrar and keep the
   TXT record in place. The challenge value is account-specific and cannot be
   supplied by this repository.
2. Create a **public** repository named `Promethean-Games/watchtdtv`. Initialize
   it with a README so the deployment action has a target repository.
3. In the source repository's Actions secrets, add
   `WATCHTDTV_PAGES_TOKEN`: a fine-grained token restricted to
   `Promethean-Games/watchtdtv`, with Contents read/write permission. Do not
   put this token in Vite environment variables or source files.
4. Configure Pages in the new repository to publish the `gh-pages` branch from
   the root directory. Add `watchtdtv.com` as its custom domain. Keep HTTPS
   enforcement enabled after GitHub has provisioned the certificate.
5. In this repository, open **Actions > Build and optionally publish standalone
   TDTV → Run workflow**. Leave `publish` false to build/inspect the artifact.
   Publishing requires a separate deliberate run with `publish` true; this
   task did not run that workflow.
6. Configure DNS only after the new Pages site lists `watchtdtv.com` as its
   custom domain. GitHub's verified Pages documentation specifies these
   records:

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

## Local implementation checks

The standalone and existing TDIAB builds both completed successfully; web lint
passed; 64 web tests passed with the Kotlin differential integration test
excluded. That integration test was started but did not complete in this
environment. A local Chromium smoke check verified the root viewer, legacy
channel deep-link refresh, and management-route fallback at 390x844, 768x1024,
and 1440x900. All three widths had no horizontal overflow or page exceptions,
and the management route remained viewer-only. Screenshots and checks used a
local build, not the live custom domain. The responsive deployment should
still be checked again after DNS/Pages setup.

## Rollback

1. Disable or remove the custom domain from the dedicated `watchtdtv` Pages
   repository; do not change the existing `TD-In-A-Box` Pages settings.
2. Restore only the prior apex and `www` records recorded at the registrar
   before cutover. Do not delete unrelated DNS records.
3. Disable the `watchtdtv` workflow or remove its Pages deployment token if the
   separate site is no longer needed.

## Remaining manual steps

The domain owner must verify the organization domain in GitHub, create and
configure the separate Pages repository, add the narrowly scoped deployment
token secret, review and manually trigger publication, and update DNS at the
registrar. The Supabase-backed public broadcast directory/synchronization is
also still required before remote public broadcasts can be considered
production-ready.

## Provider references

- [GitHub Pages custom domains and DNS records](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site)
- [Verifying a custom domain for GitHub Pages](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/verifying-your-custom-domain-for-github-pages)
