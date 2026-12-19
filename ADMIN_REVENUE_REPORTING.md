# TDTV Admin Revenue Reporting

## Stripe report

The read-only `admin-revenue` Edge Function checks the authenticated user with
`is_platform_admin_user()` before calling Stripe directly. It uses the configured
Stripe key's live or test mode, which the page labels. No Stripe secret reaches
the browser, and no transaction is created or changed.

The period is the preceding 30 × 24 hours, ending when the report starts. Stripe
balance transactions are paginated and grouped by their Stripe balance currency,
including pending and available entries. Gross is the sum of Stripe `charge`
reporting-category amounts; refunds are the absolute sum of `refund` category
amounts created in the period, even when the original charge was earlier. Net is
gross less refunds, **before** fees. The fees column sums fees attached to those
charge/refund transactions, not all Stripe fees. Figures include tax and may
include Stripe currency conversion to balance currency; no additional conversion
is applied. Disputes, separate fees, payouts and other adjustments are excluded.
These are account-wide balance activity figures, not profit or an accounting
ledger. Partial-capture reversals and failed refund/payment adjustments make the
report unavailable rather than being presented as ordinary refunds.

MRR is a separate current snapshot: active subscriptions with a paid latest
invoice and straightforward monthly or annual licensed per-unit prices, divided
by their interval (and by 12 for annual pricing). Trials and non-active
subscriptions are excluded. To avoid reporting list prices as actual recurring
revenue, **all MRR is unavailable** if any active subscription has a discount,
tax, unpaid/out-of-band invoice, credit, proration, unsupported price or an
invoice amount that cannot be matched to its recurring prices. Active counts
are Stripe status counts, not collected revenue. Reports are not an atomic Stripe
snapshot; simultaneous billing changes may be reflected across different pages.
Pagination stops with an error after 100 pages per endpoint rather than returning
partial totals. ARR, tax-exclusive revenue, historical snapshots, charts, and
exports are not implemented.

## Deployment

Deploy `admin-revenue` with JWT verification enabled, and deploy the admin
portal. The existing Stripe key must have read access to Balance Transactions,
Subscriptions, and Invoices (including expanded latest invoices). Use separate
test/live projects and keys, verify permissions and figures against Stripe in
test mode, and review the scope and limitations before production deployment.
