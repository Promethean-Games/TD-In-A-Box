# Director onboarding and billing work

## Changes and migration

`supabase/migrations/20261218050000_director_onboarding.sql` adds the per-account welcome state and authenticated provisioning/dismissal RPCs. Provisioning locks the Auth row, preserves existing access fields, rejects inactive or banned users, repairs missing TD profiles from trusted Auth metadata, and only converts a viewer when the director sign-in explicitly requests onboarding. The existing signup trigger continues to create Basic TD profiles. The migration changes the profile-protection trigger to run as the invoking role so that the trusted provisioning function can update a role while direct authenticated updates remain protected.

The dashboard offers a welcome dialog and subscription card. The account billing view uses the existing checkout, billing portal, and reconciliation functions. Checkout remains subject to `STRIPE_CHECKOUT_ENABLED` and the existing server-side duplicate-subscription checks. A return from checkout requests server reconciliation; it does not itself grant a tier. The comparison uses the entitlement catalog for limits and does not claim Stripe prices that are not exposed by the current server configuration.

## Deployment requirements

No migration, function, or frontend was deployed. Before deployment, apply migrations in order to an isolated Supabase environment, then validate the RPC under the actual Supabase roles and Auth configuration, including concurrent sessions, suspension, bans, grandfathered tiers, and signup confirmation. Review the trigger privilege change and existing RLS policies. Deploy the existing billing functions and verify their secrets, redirect origins, webhooks, and test-mode prices without enabling checkout or changing production secrets. Only after review should the migration and frontend be released together; the frontend requires the new RPC and welcome table.

## Local validation

The default, directors, admin, and TDTV builds, ESLint, TypeScript, focused portal tests, and isolated PGlite migration/billing/admin tests passed. The full portal suite had one unrelated existing failure in `adminDashboard.test.ts`: the expected CSV header omits the `request_id` column produced by the current exporter. These checks do not establish production behavior.

## Remaining blockers

- The application has substantial browser-local tournament, replay, and broadcast functionality. Client-side entitlements cannot securely enforce those local operations. Only existing server-backed operations such as TDTV publication have server-side policy checks. A trusted service or other architectural change is needed for comprehensive server-side enforcement.
- The instant replay panel has a contextual Pro+ offer that opens billing in a separate tab, preserving the tournament workflow. Premium navigation and contextual dialogs have not been added across all other feature surfaces. Existing client-side gates remain in place.
- The welcome is restricted to the dashboard, but active broadcasts in other tabs or devices are not coordinated with it. Cross-device dismissal is stored in the database, but simultaneous open dialogs are not synchronized.
- No existing conversion analytics event infrastructure was found; conversion events have not been implemented.
- Stripe does not currently expose verified price amounts or billing frequency to the portal. The comparison therefore directs customers to Stripe for those details and cannot show verified prices before checkout. Checkout availability is reported when the server is contacted.
- Automatic real-time entitlement updates across already-open tabs, full browser-level responsive/keyboard QA, actual concurrent database requests, and end-to-end Stripe test-mode payment/downgrade scenarios remain to be verified.
- Existing accounts whose profile is missing and whose trusted metadata identifies an administrator or venue administrator are deliberately not reconstructed automatically; those require trusted review to avoid privilege or data loss.
