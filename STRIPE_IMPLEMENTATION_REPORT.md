# Stripe backend implementation report

The four Stripe Edge Function entry points and their shared REST, authentication,
signature, checkout, and reconciliation utilities are implemented. Checkout is
disabled unless the server sets `STRIPE_CHECKOUT_ENABLED` to exactly `true`;
the checkout handler also requires the webhook signing secret to be present.
Do not enable it or deploy this migration until sandbox end-to-end testing,
production schema/migration-history reconciliation, and security review are
complete. No production operations were performed.

## Billing behavior

- Checkout accepts only `PRO_PLUS` and `VENUE`, uses server-side price IDs, and
  associates the authenticated Supabase UUID with a Stripe customer. A
  database reservation and Stripe idempotency keys protect concurrent creation.
  A superseded open session is expired at Stripe before a compare-and-swap
  replacement; in-flight creation and completed sessions remain blocked.
  An uncertain checkout attempt older than 20 hours is blocked for manual
  investigation rather than risking a second charge. Existing active,
  incomplete, past-due, unpaid or paused subscriptions block new checkout.
- Customer portal sessions use only the authenticated caller's customer ID and
  a fixed return URL.
- Signed webhooks and authenticated reconciliation retrieve current
  subscription state from Stripe, not the redirect or event's old snapshot.
  Database generation fencing rejects stale concurrent snapshots. A single
  database transaction records the event, updates subscriptions and tier, and
  records synchronization history. Duplicate events are not reapplied.
  Explicit customer and live/test mode fields are checked against the configured
  Stripe key, the stored customer, and every event and subscription entry.
- Active subscriptions require a paid latest invoice; trials require an
  unexpired trial period. `past_due`, `unpaid`, `incomplete`, canceled, and
  expired subscriptions do not grant paid billing access during reconciliation.
  Existing manually provisioned tiers are retained as a baseline, and
  `PLATFORM_ADMIN` roles and access are independent of billing.
- Automated Stripe events or an authenticated reconciliation are required to
  update access after a change. There is no scheduled sweep for missed events
  or elapsed periods. Auth JWT claims may remain stale until token refresh.
- Multiple entitled subscriptions, unknown prices, Stripe mode mismatches and
  unresolved checkout attempts fail closed and need operator investigation.

## Files

- `supabase/functions/create-checkout-session/index.ts`
- `supabase/functions/stripe-webhook/index.ts`
- `supabase/functions/create-customer-portal-session/index.ts`
- `supabase/functions/reconcile-stripe-subscription/index.ts`
- `supabase/functions/_shared/billing-http.ts`
- `supabase/functions/_shared/checkout-handler.ts`
- `supabase/functions/_shared/customer-portal.ts`
- `supabase/functions/_shared/reconcile-handler.ts`
- `supabase/functions/_shared/reconciliation.ts`
- `supabase/functions/_shared/webhook-handler.ts`
- `supabase/functions/_shared/stripe-signature.ts`
- `supabase/functions/_shared/billing.test.ts`
- `supabase/config.toml` — JWT verification disabled only for the webhook.
- `supabase/migrations/20261218030000_stripe_subscriptions.sql`
- `STRIPE_SUBSCRIPTIONS_MIGRATION.sql` — review copy of the migration.
- `STRIPE_SUBSCRIPTIONS_VERIFICATION.sql` — read-only schema inspection.
- `supabase/tests/package.json`, `supabase/tests/package-lock.json`, and
  `supabase/tests/stripe-subscriptions.test.mjs` — isolated PGlite database
  fixture.
- `STRIPE_SETUP_GUIDE.md` and this report.

The pre-existing frontend test-only purchase controls remain disabled; this
backend phase did not modify frontend files. The frontend is not yet wired to
these endpoints.

## Validation and limitations

Mocked handler and signature tests and Deno type-checking cover all four
functions. The isolated database fixture exercises the migration, event
deduplication and rollback, stale-generation fencing, tier changes, admin
preservation, and row-level access. It is not a substitute for testing the
actual Supabase infrastructure, Stripe sandbox API behavior, concurrent
network failures, or configured restricted-key permissions. In particular,
automatic event delivery, webhook retry behavior, Stripe portal settings, and
live-mode configuration remain external dependencies.
