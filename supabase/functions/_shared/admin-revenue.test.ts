import { describe, expect, it, vi } from 'vitest';
import { createAdminRevenueHandler } from './admin-revenue.ts';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const env = { get: (name: string) => ({
  SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service',
  STRIPE_SECRET_KEY: 'rk_test_fixture'
} as Record<string, string>)[name] };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const request = () => new Request('https://fixture.local', {
  method: 'POST', headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' }, body: '{}'
});
const end = 1800000000;
const subscription = {
  id: 'sub_1', status: 'active', livemode: false, discount: null, discounts: [],
  latest_invoice: {
    paid: true, paid_out_of_band: false, status: 'paid', currency: 'usd', amount_paid: 24000,
    amount_due: 24000, total: 24000, starting_balance: 0, total_discount_amounts: [], total_tax_amounts: [],
    lines: { has_more: false, data: [{ type: 'subscription', subscription_item: 'si_1', proration: false,
      amount: 24000, quantity: 2, price: { id: 'price_1' }, discount_amounts: [], tax_amounts: [] }] }
  },
  items: { has_more: false, data: [{ id: 'si_1', quantity: 2, price: {
    id: 'price_1', currency: 'usd', unit_amount: 12000, billing_scheme: 'per_unit',
    recurring: { interval: 'year', interval_count: 1, usage_type: 'licensed' }
  } }] }
};

function fakeFetch(options: { admin?: boolean; subscriptions?: unknown[]; adjustment?: boolean; paginate?: boolean } = {}) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.pathname === '/auth/v1/user') return json({ id: userId });
    if (url.pathname === '/rest/v1/rpc/is_platform_admin_user') return json(options.admin !== false);
    if (url.pathname === '/v1/balance_transactions') {
      if (options.paginate && !url.searchParams.has('starting_after')) return json({
        data: [{ id: 'txn_1', type: 'charge', reporting_category: 'charge', amount: 1000, fee: 59, currency: 'usd', created: end - 10 }], has_more: true
      });
      return json({ data: [
        ...(options.paginate ? [] : [{ id: 'txn_1', type: 'charge', reporting_category: 'charge', amount: 1000, fee: 59, currency: 'usd', created: end - 10 }]),
        { id: 'txn_2', type: 'refund', reporting_category: options.adjustment ? 'partial_capture_reversal' : 'refund', amount: -200, fee: 0, currency: 'usd', created: end - 5 },
        { id: 'txn_3', type: 'payment', reporting_category: 'charge', amount: 500, fee: 20, currency: 'eur', created: end - 1 }
      ], has_more: false });
    }
    if (url.pathname === '/v1/subscriptions') return json({ data: options.subscriptions ?? [subscription], has_more: false });
    throw new Error(`Unexpected request: ${url}`);
  });
}

describe('admin revenue reporting', () => {
  it('rejects non-admin users before contacting Stripe', async () => {
    const fetcher = fakeFetch({ admin: false });
    expect((await createAdminRevenueHandler(env, fetcher, () => end * 1000)(request())).status).toBe(403);
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('api.stripe.com'))).toBe(false);
  });
  it('paginates collections, separates currencies and normalizes annual subscriptions', async () => {
    const fetcher = fakeFetch({ paginate: true });
    const result = await createAdminRevenueHandler(env, fetcher, () => end * 1000)(request());
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({
      livemode: false, start: end - 30 * 86400, end, activeSubscriptions: 1,
      collections: [
        { currency: 'eur', gross: 500, refunds: 0, fees: 20, net: 500 },
        { currency: 'usd', gross: 1000, refunds: 200, fees: 59, net: 800 }
      ],
      recurring: [{ currency: 'usd', monthlyMinorUnits: 2000 }]
    });
    expect(fetcher.mock.calls.filter(([url]) => String(url).includes('/v1/balance_transactions'))).toHaveLength(2);
  });
  it('reports recurring totals as unavailable for discounts and unpaid invoices', async () => {
    for (const entry of [
      { ...subscription, discount: { id: 'di_coupon' } },
      { ...subscription, latest_invoice: { paid: false, status: 'open' } },
      { ...subscription, latest_invoice: { ...subscription.latest_invoice, total_tax_amounts: [{ amount: 10 }] } },
      { ...subscription, latest_invoice: { ...subscription.latest_invoice,
        lines: { ...subscription.latest_invoice.lines, data: [{ ...subscription.latest_invoice.lines.data[0], proration: true }] } } }
    ]) {
      const result = await createAdminRevenueHandler(env, fakeFetch({ subscriptions: [entry] }), () => end * 1000)(request());
      expect((await result.json()).recurring).toBeNull();
    }
  });
  it('refuses partial totals for unsupported balance adjustments', async () => {
    const result = await createAdminRevenueHandler(env, fakeFetch({ adjustment: true }), () => end * 1000)(request());
    expect(result.status).toBe(503);
  });
  it('rejects duplicate records on successive pages', async () => {
    const base = fakeFetch({ paginate: true });
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname === '/v1/balance_transactions' && url.searchParams.has('starting_after')) {
        return json({ data: [{ id: 'txn_1', type: 'charge', reporting_category: 'charge',
          amount: 1000, fee: 0, currency: 'usd', created: end - 10 }], has_more: false });
      }
      return base(input);
    });
    expect((await createAdminRevenueHandler(env, fetcher, () => end * 1000)(request())).status).toBe(502);
  });
  it('rejects unauthenticated callers', async () => {
    const fetcher = fakeFetch();
    const result = await createAdminRevenueHandler(env, fetcher)(new Request('https://fixture.local', { method: 'POST' }));
    expect(result.status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
