import { describe, expect, it, vi } from 'vitest';
import { adminDirectorReconcileHandler } from './admin-director-reconcile.ts';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const envValues: Record<string, string> = {
  SUPABASE_URL: 'https://fixture.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service',
  STRIPE_SECRET_KEY: 'rk_test_fixture', STRIPE_PRO_PLUS_PRICE_ID: 'price_proplus', STRIPE_VENUE_PRICE_ID: 'price_venue'
};
const env = { get: (name: string) => envValues[name] };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const request = () => new Request('https://fixture.local', {
  method: 'POST', headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
  body: JSON.stringify({ userId })
});

function fakeFetch(authorized = true) {
  return vi.fn(async (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    if (url.endsWith('/auth/v1/user')) return json({ id: userId });
    if (url.endsWith('/rpc/admin_director_tier_details')) return authorized ? json([{ user_id: userId }]) : json({}, 403);
    if (url.includes('/stripe_customers?')) return json([{ user_id: userId, stripe_customer_id: 'cus_fixture', livemode: false }]);
    if (url.endsWith('/rpc/stripe_reserve_sync')) return json([{ user_id: userId, livemode: false, generation: 1 }]);
    if (url.includes('/v1/subscriptions?')) return json({ data: [], has_more: false });
    if (url.endsWith('/rpc/stripe_apply_sync')) return json('applied');
    throw new Error(`Unexpected request: ${url}`);
  });
}

describe('admin director billing synchronization', () => {
  it('rejects unauthorized users before accessing customer or Stripe data', async () => {
    const fetcher = fakeFetch(false);
    expect((await adminDirectorReconcileHandler(env, fetcher)(request())).status).toBe(403);
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/stripe_customers?'))).toBe(false);
  });

  it('uses the existing verified reconciliation path for the requested director', async () => {
    const fetcher = fakeFetch();
    const result = await adminDirectorReconcileHandler(env, fetcher)(request());
    expect(await result.json()).toEqual({ result: 'applied' });
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/rpc/stripe_apply_sync'))).toBe(true);
  });
});
