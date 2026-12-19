# Director onboarding and freemium implementation

## Current implementation

- `20261218050000_director_onboarding.sql` implements row-locked, idempotent director provisioning and per-account welcome dismissal. Authenticated viewers become directors when they sign in to or enter the director portal, including after email confirmation; no administrator approval is required. Existing trusted roles/tiers are preserved; suspended and banned accounts are rejected. The profile trigger distinguishes direct client writes from trusted definer functions.
- `20261218060000_conversion_analytics.sql` adds restricted first-party conversion events, lifecycle triggers, a trusted checkout event RPC, and a trusted-admin aggregate report. The Stripe synchronization wrapper records a paid activation only after verified webhook reconciliation identifies an active, paid, unexpired subscription. Trialing subscriptions are not paid conversions. A subscription is counted once even across duplicate webhook events. A first post-deployment webhook for a previously active subscription can appear as an activation; historical conversions are not backfilled.
- `20261218070000_director_entitlement_enforcement.sql` checks stored account status, Auth bans, roles, and tiers for TDTV publication, database tournament format/template changes, and broadcast-config writes. Existing premium records remain available for permitted normal editing/deletion after downgrade. See [the full entitlement matrix](docs/DIRECTOR_ENTITLEMENT_MATRIX.md) for all features and gaps.
- `subscription-pricing` reads only configured Stripe prices using server credentials, validates mode, activity, recurring price shape and currency, and returns a fingerprint and synchronized subscription status. Checkout re-verifies the configured price and fingerprint and verifies any reusable session's line item. Checkout still requires `STRIPE_CHECKOUT_ENABLED=true`; no secrets or billing flags were changed. Stripe price amounts are not stored in the repository.
- Dashboard/account UI includes welcome dismissal, plan status, comparison, and billing controls. Replay, TDTV publication, sponsor placements, advanced tournament formats and templates have contextual offers. Billing opens in a new tab from the tournament, preserving the in-memory workflow.
- Client analytics use bounded, non-identifying page/feature labels and per-event UUIDs; server lifecycle and checkout records use stable keys. Raw events are not directly readable by ordinary users. The admin report shows current tier counts and period-specific unique engagement, checkout and verified paid activation accounts. The displayed conversion rate is the intersection of checkout starters and activated accounts divided by checkout starters in the same period; it is not attribution to a specific checkout.

## Deployment independence and order

Nothing has been deployed or verified in production. Review and test in a disposable isolated Supabase project first. Never point the following placeholders at production without a separate approved release.

| Component | Dependencies and independence |
| --- | --- |
| A. Basic provisioning | Requires earlier schema/admin/Stripe migrations and `20261218050000`; deploy its portal guard and UI with that migration. Existing administrator/venue accounts missing profiles need trusted review. |
| B. Director UI | Requires A. Pricing UI also requires the pricing function and billing changes; analytics UI requires D. Do not deploy the combined bundle before its dependencies. |
| C. Server entitlement checks | Requires A and trusted admin/TDTV migrations; `20261218070000` can be staged after those dependencies, but test existing records and downgrade workflows first. It does not secure local-only operations. |
| D. Analytics | `20261218060000` must follow `20261218030000` and A; it wraps `stripe_apply_sync`. The new checkout function depends on its checkout-event RPC. Deploy the migration before the function and admin UI. It is not safe to roll back independently while that checkout function is live. |
| E. Stripe checkout | Requires D, verified pricing function, checkout function, existing customer portal, reconciliation, webhook and their existing configuration. Keep `STRIPE_CHECKOUT_ENABLED` unchanged/disabled until a separate authorized billing activation. |

Migration order in this repository is: `20261216000000`, `20261216010000`, `20261217010000`, `20261217020000`, `20261217030000`, `20261218010000`, `20261218020000`, `20261218030000`, `20261218040000`, `20261218050000`, `20261218060000`, then `20261218070000`. Apply only migrations not already recorded by the target. The pre-existing platform-admin provisioning migration requires its confirmed Auth account; do not bypass that prerequisite.

## Local validation

The three portal builds, ESLint, TypeScript, all 117 web tests, 37 Stripe handler tests, and three isolated PGlite database tests passed. The old CSV test was corrected to require the complete current header, including the audit correlation `request_id`, and its corresponding row value.

Headless Edge exercised the account comparison page with isolated local Basic, Pro+ and Venue fixtures at all six requested widths; those checks found no horizontal overflow or horizontally clipped controls on that page. The Basic welcome dialog was also checked at each width for viewport bounds, initial focus and the presence of its upgrade and dismissal controls. Screenshots are session artifacts, not production data; representative mobile screenshots were inspected. This was not a full visual or keyboard review of all controls, premium dialogs, live broadcasts, or real Stripe pricing. The local environment did not provide the Supabase CLI, Docker or PostgreSQL client/server needed for genuine independent-connection provisioning tests.

## Staging checklist

1. Install the Supabase CLI and run an isolated local Supabase stack or use an explicitly designated disposable staging project. Ensure `TDIAB_STAGING_DB_URL` and `TDIAB_STAGING_PROJECT_REF` identify that environment, not production. Back up the target and review all SQL and policies.
2. From the repository root, preview and then apply to **staging only**:
   ```powershell
   supabase db push --db-url $env:TDIAB_STAGING_DB_URL --dry-run
   supabase db push --db-url $env:TDIAB_STAGING_DB_URL
   ```
3. Configure the existing Supabase service-role access, Stripe restricted test key, webhook signing secret, distinct Pro+/Venue recurring price IDs and Stripe test-mode webhook on staging only. Do not print or commit values. Leave `STRIPE_CHECKOUT_ENABLED` disabled unless test-mode checkout is expressly approved in the isolated environment. Verify price IDs and checkout/portal redirect URLs point to intended test destinations.
4. Deploy the existing `stripe-webhook`, `reconcile-stripe-subscription`, and `create-customer-portal-session` functions together with the updated `create-checkout-session` and new `subscription-pricing` to staging. For example, from the repository root:
   ```powershell
   supabase functions deploy subscription-pricing --project-ref $env:TDIAB_STAGING_PROJECT_REF
   supabase functions deploy create-checkout-session --project-ref $env:TDIAB_STAGING_PROJECT_REF
   supabase functions deploy create-customer-portal-session --project-ref $env:TDIAB_STAGING_PROJECT_REF
   supabase functions deploy reconcile-stripe-subscription --project-ref $env:TDIAB_STAGING_PROJECT_REF
   supabase functions deploy stripe-webhook --project-ref $env:TDIAB_STAGING_PROJECT_REF
   ```
5. Build the three portal targets from `web` with `npm run build:directors`, `npm run build:admin`, and `npm run build:tdtv`; publish only to staging hosts. Confirm browser environment variables contain no private credentials.
6. Smoke-test confirmed signup, legacy repair, explicit viewer onboarding, suspended/banned denial, simultaneous requests on the same and different accounts, welcome dismissal on two devices, and retained Pro+/Venue/admin data. Verify direct REST/RPC calls with manipulated client tier cannot mutate protected resources.
7. Test checkout disabled; then, only in approved Stripe test mode, verify price, billing interval, resumed session price, paid webhook, duplicate webhook, trial, failure, cancellation, downgrade, portal return and repeat checkout. Confirm no redirect alone grants access, the correct paid tier appears, and conversion counts change once. Verify admin-only analytics and time-period denominators.
8. Complete real browser QA for welcome, pricing, contextual gates, keyboard access and active workflows at 375, 390, 768, 1024, 1440 and 1920 pixels on all three tiers.

## Rollback

Disable checkout using the existing server-side flag through the authorized operations process before rolling back billing. Revert the frontend to the previous compatible build and deploy the previous checkout function **before** removing analytics or pricing dependencies. Restore the previous server function/policies using a reviewed forward migration or a staging snapshot; the analytics migration renamed the original synchronization function to `stripe_apply_sync_internal`, so blindly dropping the wrapper would break billing. Restore TDTV and broadcast-config policies and triggers only through a reviewed forward migration. Do not delete profile, tournament, channel, billing, welcome, or analytics data as a rollback shortcut. Reconcile Stripe after recovery and verify permissions; database snapshot restoration is a last-resort operational decision with its own data-loss window.

## Remaining blockers and limitations

- Local tournament, camera, replay, and media processing cannot be protected from modified clients. Server-backed advanced overlays, sponsorship settings, tournament-count/template limits and some other operations lack complete server enforcement; see the matrix. Comprehensive security requires trusted processing and authoritative server persistence.
- Premium offers do not yet cover every feature surface. The Basic broadcast tab remains a grouped offer. The welcome cannot detect an active broadcast on a different device, and entitlement changes are not pushed to all open tabs.
- The price endpoint supports only active, fixed, licensed recurring Stripe prices. Unsupported configurations fail closed. Historical Pro pricing is not configured in Stripe and is not invented. Existing subscriber price changes must be reviewed because reconciliation maps configured price IDs.
- Conversion analytics begins at deployment, is not historical, and client-reported interactions are not fraud-proof. Event UUID deduplication handles retries with the same key; repeated distinct clicks count separately. No backfill or retention policy is configured.
- An actual multi-connection PostgreSQL/Supabase concurrency test and real Supabase/Stripe test-mode end-to-end testing were not available locally. PGlite isolated migration tests do not establish network/session concurrency or production RLS compatibility.
- Browser QA with an isolated, network-free fixture can exercise layouts but cannot verify real authenticated sessions, live prices, checkout, cross-device welcome behavior, or live broadcast preservation. Full visual and keyboard review remains required.
