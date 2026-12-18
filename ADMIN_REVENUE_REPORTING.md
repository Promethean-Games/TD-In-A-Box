# TDTV Admin Revenue Reporting

## Current state

The portal reads the existing `stripe_subscriptions` synchronization table under trusted-admin RLS. The current records include tier, status, Stripe references, billing-period timestamps, cancellation flags, and live/test mode. They do not include price amount, billing interval, invoice line items, payment/refund totals, tax, currency, or processing fees.

Accordingly, MRR, ARR, gross collections, refunds, net collections, ARPA, revenue charts, and transaction exports are displayed as unavailable. A subscription count is not collected revenue. No live financial transaction is created or changed by the admin portal.

## Reporting definitions required before activation

- **MRR:** monthly-equivalent recurring amount for eligible paid subscriptions; annual prices divided by 12. Trials and unpaid/delinquent invoices are excluded. Discounts must use the charged recurring amount, not list price.
- **ARR:** MRR × 12 for a defined reporting snapshot; not a cash collection.
- **Gross collections:** successful, paid invoice/payment amounts, grouped by currency and collection timestamp. Failed/open invoices are excluded.
- **Refunds and net collections:** record refunds separately; net collections are gross collected less refunds. Processing fees are separately reported; net collections are not accounting profit.
- **Taxes:** shown separately and excluded from subscription revenue when tax detail is available.
- **Cancellations:** scheduled cancellation remains entitled through its paid-through period; canceled subscriptions are excluded from future recurring snapshots after entitlement ends.
- **Currencies:** never combine currencies without an explicit, timestamped conversion source and documented conversion policy.
- **Idempotency:** Stripe event IDs and invoice/payment identifiers must be unique; duplicate webhooks must not increase totals.

Implement these definitions in trusted server-side aggregates over verified Stripe data before enabling monetary cards or transaction CSV exports. Stripe secrets must remain server-side.
