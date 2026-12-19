import { authenticatedUser, handleError, HttpError, methodCheck, required, response, stripe, stripeLivemode } from './billing-http.ts';
import type { Environment, Fetch } from './billing-http.ts';

type StripeList<T> = { data: T[]; has_more: boolean };
type BalanceTransaction = { id: string; type: string; reporting_category: string; amount: number; fee: number; currency: string; created: number };
type Subscription = {
  id: string;
  status: string;
  livemode: boolean;
  discount?: unknown;
  discounts?: unknown[];
  latest_invoice: {
    paid: boolean; paid_out_of_band: boolean; status: string; currency: string;
    amount_paid: number; amount_due: number; total: number; starting_balance: number;
    total_discount_amounts: unknown[]; total_tax_amounts: unknown[];
    lines: { has_more: boolean; data: Array<{
      type: string; subscription_item: string | null; proration: boolean; amount: number;
      quantity: number | null; price: { id: string } | null; discount_amounts: unknown[]; tax_amounts: unknown[];
    }> };
  } | string | null;
  items: { data: Array<{
    id: string;
    quantity: number | null;
    discount?: unknown;
    discounts?: unknown[];
    price: {
      id: string;
      currency: string;
      unit_amount: number | null;
      billing_scheme: string;
      recurring: { interval: string; interval_count: number; usage_type: string } | null;
    };
  }>; has_more: boolean };
};
type Totals = { currency: string; gross: number; refunds: number; fees: number; net: number };
const MAX_PAGES = 100;

async function listAll<T extends { id: string }>(
  env: Environment, fetcher: Fetch, path: string, query: URLSearchParams
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await stripe<StripeList<T>>(env, fetcher, `${path}?${query}`);
    if (!result || !Array.isArray(result.data) || typeof result.has_more !== 'boolean') {
      throw new HttpError(502, 'Stripe returned an incomplete revenue report.');
    }
    for (const item of result.data) {
      if (!item || typeof item.id !== 'string' || !item.id || seen.has(item.id)) {
        throw new HttpError(502, 'Stripe returned duplicate or invalid revenue records.');
      }
      seen.add(item.id);
      rows.push(item);
    }
    if (!result.has_more) return rows;
    if (!result.data.length) throw new HttpError(502, 'Stripe returned an incomplete revenue report.');
    query.set('starting_after', result.data[result.data.length - 1].id);
  }
  throw new HttpError(503, 'Revenue report exceeds the supported size; no partial totals were returned.');
}

function collectionTotals(transactions: BalanceTransaction[], start: number, end: number): Totals[] {
  const totals = new Map<string, Totals>();
  for (const transaction of transactions) {
    if (typeof transaction.reporting_category !== 'string') {
      throw new HttpError(502, 'Stripe returned an incomplete balance transaction.');
    }
    if (['partial_capture_reversal', 'refund_failure', 'charge_failure'].includes(transaction.reporting_category)) {
      throw new HttpError(503, 'This period contains payment adjustments that require reconciliation before reporting.');
    }
    if (!['charge', 'refund'].includes(transaction.reporting_category)) continue;
    if (!/^[a-z]{3}$/.test(transaction.currency) || !Number.isSafeInteger(transaction.amount)
      || !Number.isSafeInteger(transaction.fee) || transaction.fee < 0
      || !Number.isInteger(transaction.created) || transaction.created < start || transaction.created >= end) {
      throw new HttpError(502, 'Stripe returned invalid collection data.');
    }
    const isRefund = transaction.reporting_category === 'refund';
    if ((isRefund && transaction.amount > 0) || (!isRefund && transaction.amount < 0)) {
      throw new HttpError(502, 'Stripe returned an unsupported collection adjustment.');
    }
    const row = totals.get(transaction.currency) ?? { currency: transaction.currency, gross: 0, refunds: 0, fees: 0, net: 0 };
    if (isRefund) row.refunds -= transaction.amount;
    else row.gross += transaction.amount;
    row.fees += transaction.fee;
    row.net = row.gross - row.refunds;
    if (![row.gross, row.refunds, row.fees, row.net].every(Number.isSafeInteger)) {
      throw new HttpError(502, 'Revenue total exceeds supported precision.');
    }
    totals.set(row.currency, row);
  }
  return [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

function recurringTotals(subscriptions: Subscription[], livemode: boolean): { currency: string; monthlyMinorUnits: number }[] | null {
  const totals = new Map<string, number>();
  for (const subscription of subscriptions) {
    if (subscription.status !== 'active' || subscription.livemode !== livemode || subscription.discount
      || (subscription.discounts && subscription.discounts.length > 0)
      || !subscription.latest_invoice || typeof subscription.latest_invoice === 'string'
      || subscription.latest_invoice.status !== 'paid' || !subscription.latest_invoice.paid
      || subscription.latest_invoice.paid_out_of_band !== false
      || subscription.latest_invoice.starting_balance !== 0
      || !Array.isArray(subscription.latest_invoice.total_discount_amounts) || subscription.latest_invoice.total_discount_amounts.length > 0
      || !Array.isArray(subscription.latest_invoice.total_tax_amounts) || subscription.latest_invoice.total_tax_amounts.length > 0
      || !subscription.latest_invoice.lines || subscription.latest_invoice.lines.has_more !== false
      || !Array.isArray(subscription.latest_invoice.lines.data)
      || !subscription.items || subscription.items.has_more !== false || !Array.isArray(subscription.items.data)
      || subscription.items.data.length === 0
      || subscription.latest_invoice.lines.data.length !== subscription.items.data.length) return null;
    let expectedInvoiceAmount = 0;
    const matchedLines = new Set<number>();
    for (const item of subscription.items.data) {
      const price = item.price;
      const recurring = price?.recurring;
      if (item.discount || (item.discounts && item.discounts.length > 0)
        || !price || typeof item.id !== 'string' || typeof price.id !== 'string'
        || !/^[a-z]{3}$/.test(price.currency) || price.currency !== subscription.latest_invoice.currency
        || price.billing_scheme !== 'per_unit'
        || !Number.isSafeInteger(price.unit_amount) || (price.unit_amount ?? -1) < 0
        || !Number.isSafeInteger(item.quantity) || (item.quantity ?? 0) < 1
        || !recurring || recurring.usage_type !== 'licensed'
        || !Number.isSafeInteger(recurring.interval_count) || recurring.interval_count < 1
        || !['month', 'year'].includes(recurring.interval)) return null;
      const lineIndex = subscription.latest_invoice.lines.data.findIndex((line, index) =>
        !matchedLines.has(index) && line.type === 'subscription' && line.subscription_item === item.id
        && line.proration === false && line.quantity === item.quantity && line.price?.id === price.id
        && line.amount === price.unit_amount! * item.quantity!
        && Array.isArray(line.discount_amounts) && line.discount_amounts.length === 0
        && Array.isArray(line.tax_amounts) && line.tax_amounts.length === 0);
      if (lineIndex < 0) return null;
      matchedLines.add(lineIndex);
      const monthly = price.unit_amount! * item.quantity! /
        (recurring.interval_count * (recurring.interval === 'year' ? 12 : 1));
      expectedInvoiceAmount += price.unit_amount! * item.quantity!;
      const total = (totals.get(price.currency) ?? 0) + monthly;
      if (!Number.isFinite(total) || total > Number.MAX_SAFE_INTEGER) return null;
      totals.set(price.currency, total);
    }
    if (!Number.isSafeInteger(expectedInvoiceAmount) || expectedInvoiceAmount <= 0
      || subscription.latest_invoice.total !== expectedInvoiceAmount
      || subscription.latest_invoice.amount_due !== expectedInvoiceAmount
      || subscription.latest_invoice.amount_paid !== expectedInvoiceAmount) return null;
  }
  return [...totals].map(([currency, monthlyMinorUnits]) => ({ currency, monthlyMinorUnits }))
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

export function createAdminRevenueHandler(env: Environment, fetcher: Fetch, now: () => number = Date.now) {
  return async (request: Request): Promise<Response> => {
    const invalidMethod = methodCheck(request);
    if (invalidMethod) return invalidMethod;
    try {
      await authenticatedUser(env, fetcher, request);
      const authorization = request.headers.get('authorization') ?? '';
      const check = await fetcher(`${required(env, 'SUPABASE_URL')}/rest/v1/rpc/is_platform_admin_user`, {
        method: 'POST',
        headers: { apikey: required(env, 'SUPABASE_SERVICE_ROLE_KEY'), authorization, 'content-type': 'application/json' },
        body: '{}'
      });
      if (!check.ok) throw new HttpError(403, 'Trusted platform administrator required.');
      if (await check.json() !== true) throw new HttpError(403, 'Trusted platform administrator required.');

      const end = Math.floor(now() / 1000);
      const start = end - 30 * 24 * 60 * 60;
      const balanceQuery = new URLSearchParams({ limit: '100', 'created[gte]': String(start), 'created[lt]': String(end) });
      const subscriptionQuery = new URLSearchParams({ limit: '100', status: 'active' });
      subscriptionQuery.append('expand[]', 'data.latest_invoice');
      const [transactions, subscriptions] = await Promise.all([
        listAll<BalanceTransaction>(env, fetcher, 'balance_transactions', balanceQuery),
        listAll<Subscription>(env, fetcher, 'subscriptions', subscriptionQuery)
      ]);
      const report = response(200, {
        livemode: stripeLivemode(env), start, end,
        collections: collectionTotals(transactions, start, end),
        recurring: recurringTotals(subscriptions, stripeLivemode(env)),
        activeSubscriptions: subscriptions.length
      });
      report.headers.set('Cache-Control', 'no-store');
      return report;
    } catch (error) {
      return handleError(error);
    }
  };
}
