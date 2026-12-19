# Stripe backend setup

**Do not deploy or enable checkout yet.** The backend has local mocked and
isolated database tests, but requires end-to-end sandbox testing and review.
Reconcile the production project's actual schema and migration history before
applying any SQL; existing bootstrap SQL may have created objects without
recording individual CLI migrations. Apply the reviewed billing migration
`supabase/migrations/20261218030000_stripe_subscriptions.sql` only after its
prerequisites and production history have been confirmed. Run
`STRIPE_SUBSCRIPTIONS_VERIFICATION.sql` read-only afterward.

Use separate Supabase projects and separate Stripe test/live keys and prices.
Configure `STRIPE_SECRET_KEY`, `STRIPE_PRO_PLUS_PRICE_ID`,
`STRIPE_VENUE_PRICE_ID`, and `STRIPE_WEBHOOK_SECRET` as Edge Function secrets.
The runtime also supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
Checkout requires `STRIPE_CHECKOUT_ENABLED=true`; unset or any other value
disables it. Do not enable production checkout until webhook delivery and
payment verification have been verified. Restricted `rk_test_` and `rk_live_`
keys are supported.

Based on the implemented Stripe API calls, configure the restricted key with:

- Customers: **Write** (`customer_write`) for customer creation.
- Checkout Sessions: **Write** (`checkout_session_write`) for creation and
  retrieval and expiration of superseded sessions.
- Subscriptions: **Read** (`subscription_read`) for listing subscriptions.
- Invoices: **Read** (`invoice_read`) for the expanded latest invoice.
- Balance Transactions: **Read** for the administrator revenue report.
- Customer Portal: **Write** (`customer_portal_write`) for portal sessions.

Verify these permissions in the Stripe sandbox, including nested expansions,
before configuring production. Stripe's
[permission reference](https://docs.stripe.com/keys/permissions-reference)
defines endpoint permissions; write includes read.

After review and explicit authorization, the intended deployment commands are:

```powershell
.\node_modules\.bin\supabase.cmd functions deploy admin-revenue --project-ref krzzosdfqsnanaffrbps
.\node_modules\.bin\supabase.cmd functions deploy create-checkout-session --project-ref krzzosdfqsnanaffrbps
.\node_modules\.bin\supabase.cmd functions deploy stripe-webhook --project-ref krzzosdfqsnanaffrbps --no-verify-jwt
.\node_modules\.bin\supabase.cmd functions deploy create-customer-portal-session --project-ref krzzosdfqsnanaffrbps
.\node_modules\.bin\supabase.cmd functions deploy reconcile-stripe-subscription --project-ref krzzosdfqsnanaffrbps
```

The webhook URL is
`https://krzzosdfqsnanaffrbps.supabase.co/functions/v1/stripe-webhook`.
Set the endpoint's signing secret securely as `STRIPE_WEBHOOK_SECRET` and
subscribe to `checkout.session.completed`,
`checkout.session.async_payment_succeeded`,
`checkout.session.async_payment_failed`, `customer.subscription.created`,
`customer.subscription.updated`, `customer.subscription.deleted`,
`invoice.paid`, `invoice.payment_failed`, and
`invoice.payment_action_required`. The endpoint verifies the raw-body
signature and intentionally does not use a Supabase JWT; all customer-facing
functions authenticate users.

Enable the necessary subscription updates, payment-method changes, cancellation
and resumption in Stripe Customer Portal settings. There is no scheduled sweep
for missed events or elapsed subscription periods; use authenticated
reconciliation and monitor webhook failures until an appropriate recovery job
has been designed and tested. An unresolved checkout attempt older than
20 hours requires operator investigation. A change of plan expires an existing
open session before reserving a new one. An unresolved in-flight or completed
session is not replaced automatically.

To run the local database fixture, install its declared development dependency
with `npm install --prefix .\supabase\tests` and run
`npm --prefix .\supabase\tests test`. Mocked function tests run with
`.\web\node_modules\.bin\vitest.cmd run --config .\web\vite.config.ts supabase/functions/_shared/billing.test.ts web/src/lib/stripeSignature.test.ts`.
