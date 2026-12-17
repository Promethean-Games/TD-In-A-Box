# TDTV custom domain setup

## Architecture and current state

The live Pages configuration was re-checked on 2026-12-17 after
`watchtdtv.com` reported a blank page. GitHub's Pages API reports
`watchtdtv.com` as the custom domain on this repository, with the legacy
`gh-pages` branch source and HTTPS enforcement disabled.

The blank page was caused by a deployment-base mismatch: the live root HTML
referenced `/TD-In-A-Box/assets/...`, but those asset URLs return 404 on
`watchtdtv.com`. The root asset directory does serve files, confirming that
the published HTML and asset layout do not match. The Pages workflow has been
corrected to build and publish the standalone TDTV app at `/`. This workflow
change has **not** been run or deployed.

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
   custom domain. Enable **Enforce HTTPS** after GitHub provisions the
   certificate. It was disabled at the last API check.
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

The standalone root build completed after the asset-path diagnosis. It emits
`index.html`, CSS and JavaScript under `assets/`, and `CNAME` at the output
root. The production build and lint passed, and all 66 web tests passed,
including the Kotlin differential test. The live domain still serves the old
project-base HTML until the corrected Pages workflow is approved and deployed.
Local checks do not confirm the remote deployment or custom-domain HTTPS
setting.

## Rollback

1. Revert the Pages workflow artifact selection to the previous deployment
   only if the previous page is known to be functional; that version currently
   produces broken root asset URLs on the custom domain.
2. Do not remove the custom domain or alter DNS as a rollback for an asset-path
   issue. If changing the domain-hosting architecture, first record and review
   all DNS and Pages settings and preserve unrelated records.

## Remaining manual steps

The code change is not live until an authorized person approves and runs the
Pages deployment workflow. The domain owner must enable HTTPS in the GitHub
Pages dashboard once the certificate is ready. Do not alter DNS: the current
domain resolves to GitHub Pages. Decide separately how TDIAB will be hosted,
since the current Pages custom domain is attached to this repository. The
Supabase-backed public broadcast directory/synchronization is also still
required before remote public broadcasts can be considered production-ready.

## Provider references

- [GitHub Pages custom domains and DNS records](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site)
- [Verifying a custom domain for GitHub Pages](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/verifying-your-custom-domain-for-github-pages)
