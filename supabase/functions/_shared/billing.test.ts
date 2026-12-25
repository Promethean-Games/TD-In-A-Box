import { createHash, createHmac, webcrypto } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createCheckoutHandler } from './checkout-handler.ts';
import { createPortalHandler } from './customer-portal.ts';
import { createReconcileHandler } from './reconcile-handler.ts';
import { createWebhookHandler } from './webhook-handler.ts';
import { createPricingHandler } from './pricing.ts';

vi.stubGlobal('crypto', webcrypto);
const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const envValues: Record<string, string> = {
  SUPABASE_URL: 'https://krzzosdfqsnanaffrbps.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'fixture-service',
  STRIPE_SECRET_KEY: 'rk_test_fixture',
  STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
  STRIPE_PRO_PLUS_PRICE_ID: 'price_proplus',
  STRIPE_VENUE_PRICE_ID: 'price_venue',
  STRIPE_CHECKOUT_ENABLED: 'true'
};
const env = { get: (name: string) => envValues[name] };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const customer = { user_id: userId, stripe_customer_id: 'cus_fixture', livemode: false };
const fingerprint = (tier: 'PRO_PLUS' | 'VENUE', live = false) => createHash('sha256')
  .update(JSON.stringify([tier, tier === 'VENUE' ? 'price_venue' : 'price_proplus', live, 'usd', 999, 'month', 1])).digest('hex');
const authRequest = (body: unknown = {}) => new Request('https://fixture.local', {
  method: 'POST', headers: { authorization: 'Bearer fixture', 'content-type': 'application/json' },
  body: JSON.stringify(body && typeof body === 'object' && 'tier' in body && (body.tier === 'PRO_PLUS' || body.tier === 'VENUE')
    ? { offerFingerprint: fingerprint(body.tier), ...body } : body)
});

function fakeFetch(status = 'active', paid = true) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.endsWith('/auth/v1/user')) return json({ id: userId, email: 'fixture@example.com' });
    if (url.includes('/v1/prices/')) return json({
      id: url.split('/').pop(), active: true, livemode: false, type: 'recurring',
      currency: 'usd', unit_amount: 999, billing_scheme: 'per_unit',
      recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' }
    });
    if (url.includes('/stripe_customers?')) return json([customer]);
    if (url.endsWith('/rpc/stripe_reserve_checkout')) {
      return json([{ attempt_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', tier: 'PRO_PLUS',
        created_at: new Date().toISOString(), stripe_session_id: null, selection_matches: true }]);
    }
    if (url.endsWith('/rpc/stripe_reserve_sync')) return json([{ user_id: userId, livemode: false, generation: 1 }]);
    if (url.endsWith('/rpc/stripe_apply_sync')) return json('applied');
    if (url.endsWith('/rpc/record_checkout_started')) return json(null);
    if (url.includes('/v1/subscriptions?')) return json({ data: status === 'none' ? [] : [{
      id: 'sub_fixture', customer: customer.stripe_customer_id, status, livemode: false,
      current_period_start: 1700000000, current_period_end: 4102444800,
      cancel_at_period_end: false, cancel_at: null, canceled_at: null,
      latest_invoice: { paid, status: paid ? 'paid' : 'open' },
      items: { data: [{ price: { id: 'price_proplus' } }] }
    }], has_more: false });
    if (url.endsWith('/v1/checkout/sessions')) return json({ id: 'cs_test_fixture', customer: 'cus_fixture',
      status: 'open', livemode: false, url: 'https://checkout.stripe.com/fixture' });
    if (url.includes('/stripe_checkout_attempts?')) return json([{ attempt_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }]);
    if (url.endsWith('/v1/billing_portal/sessions')) return json({ url: 'https://billing.stripe.com/fixture' });
    throw new Error(`Unexpected mock request: ${url} ${init?.method ?? 'GET'}`);
  });
}

describe('checkout handler', () => {
  it('rejects stale pricing before reserving a checkout', async () => {
    const fetcher = fakeFetch('none');
    const result = await createCheckoutHandler(env, fetcher)(authRequest({ tier: 'PRO_PLUS', offerFingerprint: 'a'.repeat(64) }));
    expect(result.status).toBe(409);
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/rpc/stripe_reserve_checkout'))).toBe(false);
  });
  it('rejects missing offers before reserving a checkout', async () => {
    const fetcher = fakeFetch('none');
    const result = await createCheckoutHandler(env, fetcher)(authRequest({ tier: 'PRO_PLUS', offerFingerprint: null }));
    expect(result.status).toBe(400);
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/rpc/stripe_reserve_checkout'))).toBe(false);
  });
  it('fails closed without the feature flag and does not call external services', async () => {
    const fetcher = fakeFetch();
    const disabled = { get: (key: string) => key === 'STRIPE_CHECKOUT_ENABLED' ? undefined : env.get(key) };
    expect((await createCheckoutHandler(disabled, fetcher)(authRequest({ tier: 'PRO_PLUS' }))).status).toBe(503);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('creates an idempotent session for an authenticated user and rejects duplicates', async () => {
    const fetcher = fakeFetch('none');
    const handler = createCheckoutHandler(env, fetcher);
    expect((await handler(authRequest({ tier: 'PRO_PLUS' }))).status).toBe(200);
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith('/v1/checkout/sessions'));
    expect((call?.[1]?.headers as Record<string, string>)['idempotency-key']).toBe('checkout-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    expect((await createCheckoutHandler(env, fakeFetch())(authRequest({ tier: 'PRO_PLUS' }))).status).toBe(409);
  });
  it('uses explicit staging checkout destinations and never falls back to production', async () => {
    const values: Record<string, string> = { ...envValues, APP_ENV: 'staging',
      SUPABASE_URL: 'https://waaztkmnfqwogxwntbbk.supabase.co',
      STRIPE_CHECKOUT_SUCCESS_URL: 'https://tdiab-directors-staging.pages.dev/account?section=billing&checkout=success',
      STRIPE_CHECKOUT_CANCEL_URL: 'https://tdiab-directors-staging.pages.dev/account?section=billing&checkout=canceled' };
    const stage = { get: (name: string) => values[name] };
    const fetcher = fakeFetch('none');
    expect((await createCheckoutHandler(stage, fetcher)(authRequest({ tier: 'PRO_PLUS' }))).status).toBe(200);
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith('/v1/checkout/sessions'));
    const params = new URLSearchParams(String(call?.[1]?.body));
    expect(params.get('success_url')).toBe(values.STRIPE_CHECKOUT_SUCCESS_URL);
    expect(params.get('cancel_url')).toBe(values.STRIPE_CHECKOUT_CANCEL_URL);
    delete values.STRIPE_CHECKOUT_SUCCESS_URL;
    expect((await createCheckoutHandler(stage, fakeFetch('none'))(authRequest({ tier: 'PRO_PLUS' }))).status).toBe(503);
  });
  it('rejects invalid tiers and unauthenticated callers', async () => {
    const fetcher = fakeFetch();
    expect((await createCheckoutHandler(env, fetcher)(authRequest({ tier: 'VENUE_ADMIN' }))).status).toBe(400);
    expect((await createCheckoutHandler(env, fetcher)(new Request('https://fixture.local', { method: 'POST' }))).status).toBe(401);
  });
  it('accepts restricted live keys without requiring an sk_ prefix', async () => {
    const liveEnv = { get: (name: string) => name === 'STRIPE_SECRET_KEY' ? 'rk_live_fixture' : env.get(name) };
    const base = fakeFetch('none');
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const result = await base(input, init);
      if (String(input).includes('/v1/prices/')) return json({ ...(await result.json()), livemode: true });
      if (String(input).includes('/stripe_customers?')) return json([{ ...customer, livemode: true }]);
      if (String(input).endsWith('/v1/checkout/sessions')) {
        return json({ id: 'cs_live_fixture', customer: 'cus_fixture', status: 'open',
          livemode: true, url: 'https://checkout.stripe.com/fixture' });
      }
      return result;
    });
    expect((await createCheckoutHandler(liveEnv, fetcher)(authRequest({ tier: 'PRO_PLUS', offerFingerprint: fingerprint('PRO_PLUS', true) }))).status).toBe(200);
  });
  it('creates and associates a customer for a new account', async () => {
    const base = fakeFetch('none');
    let associated = false;
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (url.includes('/stripe_customers?') && init?.method === 'POST') { associated = true; return json([customer]); }
      if (url.includes('/stripe_customers?')) return json(associated ? [customer] : []);
      if (url.includes('/profiles?')) return json([{ tier: 'BASIC' }]);
      if (url.endsWith('/v1/customers')) return json({ id: 'cus_fixture', livemode: false });
      return base(input, init);
    });
    expect((await createCheckoutHandler(env, fetcher)(authRequest({ tier: 'PRO_PLUS' }))).status).toBe(200);
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith('/v1/customers'));
    expect((call?.[1]?.headers as Record<string, string>)['idempotency-key']).toMatch(/^customer-/);
  });
    it('expires the old open session before atomically switching to Venue', async () => {
      const base = fakeFetch('none');
      let replaced = false;
      const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        if (url.endsWith('/rpc/stripe_reserve_checkout')) return json([{ attempt_id: 'old', tier: 'PRO_PLUS',
          stripe_session_id: 'cs_test_old', created_at: new Date().toISOString(), selection_matches: false }]);
        if (url.endsWith('/v1/checkout/sessions/cs_test_old')) return json({ id: 'cs_test_old',
          customer: 'cus_fixture', livemode: false, status: 'open', url: 'https://checkout.stripe.com/old' });
        if (url.endsWith('/v1/checkout/sessions/cs_test_old/expire')) return json({ id: 'cs_test_old',
          customer: 'cus_fixture', livemode: false, status: 'expired' });
        if (url.endsWith('/rpc/stripe_replace_checkout')) {
          expect(fetcher.mock.calls.some(([prior]) => String(prior).endsWith('/cs_test_old/expire'))).toBe(true);
          replaced = true;
          return json([{ attempt_id: 'new', tier: 'VENUE', stripe_session_id: null, created_at: new Date().toISOString() }]);
        }
        if (url.endsWith('/v1/checkout/sessions')) {
          expect(replaced).toBe(true);
          expect(new URLSearchParams(String(init?.body)).get('line_items[0][price]')).toBe('price_venue');
        }
        return base(input, init);
      });
      expect((await createCheckoutHandler(env, fetcher)(authRequest({ tier: 'VENUE' }))).status).toBe(200);
    });
    it.each(['complete', 'unknown'])('does not replace a %s session', async (status) => {
      const base = fakeFetch('none');
      const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        if (url.endsWith('/rpc/stripe_reserve_checkout')) return json([{ attempt_id: 'old', tier: 'PRO_PLUS',
          stripe_session_id: 'cs_test_old', created_at: new Date().toISOString() }]);
        if (url.endsWith('/v1/checkout/sessions/cs_test_old')) return json({ id: 'cs_test_old',
          customer: 'cus_fixture', livemode: false, status, url: 'https://checkout.stripe.com/old' });
        return base(input, init);
      });
      expect((await createCheckoutHandler(env, fetcher)(authRequest({ tier: 'VENUE' }))).status).toBe(409);
      expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/rpc/stripe_replace_checkout'))).toBe(false);
    });
    it('does not replace a session if Stripe fails to expire it', async () => {
      const base = fakeFetch('none');
      const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        if (url.endsWith('/rpc/stripe_reserve_checkout')) return json([{ attempt_id: 'old', tier: 'PRO_PLUS',
          stripe_session_id: 'cs_test_old', created_at: new Date().toISOString() }]);
        if (url.endsWith('/v1/checkout/sessions/cs_test_old')) return json({ id: 'cs_test_old',
          customer: 'cus_fixture', livemode: false, status: 'open', url: 'https://checkout.stripe.com/old' });
        if (url.endsWith('/v1/checkout/sessions/cs_test_old/expire')) return json({ error: 'already complete' }, 400);
        return base(input, init);
      });
      expect((await createCheckoutHandler(env, fetcher)(authRequest({ tier: 'VENUE' }))).status).toBe(502);
      expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/rpc/stripe_replace_checkout'))).toBe(false);
    });
    it('does not create a session when a concurrent replacement wins', async () => {
      const base = fakeFetch('none');
      const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        if (url.endsWith('/rpc/stripe_reserve_checkout')) return json([{ attempt_id: 'old', tier: 'PRO_PLUS',
          stripe_session_id: 'cs_test_old', created_at: new Date().toISOString() }]);
        if (url.endsWith('/v1/checkout/sessions/cs_test_old')) return json({ id: 'cs_test_old',
          customer: 'cus_fixture', livemode: false, status: 'expired', url: null });
        if (url.endsWith('/rpc/stripe_replace_checkout')) return json([]);
        return base(input, init);
      });
      expect((await createCheckoutHandler(env, fetcher)(authRequest({ tier: 'VENUE' }))).status).toBe(409);
      expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/v1/checkout/sessions'))).toBe(false);
    });
    it('does not create another session while the previous creation is unresolved', async () => {
      const fetcher = fakeFetch('none');
      expect((await createCheckoutHandler(env, fetcher)(authRequest({ tier: 'VENUE' }))).status).toBe(409);
      expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/v1/checkout/sessions'))).toBe(false);
    });
});

describe('pricing handler', () => {
  it('returns only configured verified prices and synchronized subscription status', async () => {
    const base = fakeFetch();
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes('/stripe_subscriptions?') ? json([{ tier: 'PRO_PLUS', status: 'active', current_period_end: null }]) : base(input, init));
    const result = await createPricingHandler(env, fetcher)(authRequest());
    expect(result.status).toBe(200);
    const body = await result.json();
    expect(body.offers).toHaveLength(2);
    expect(body.offers[0]).toMatchObject({ tier: 'PRO_PLUS', currency: 'usd', unitAmount: 999, interval: 'month', fingerprint: fingerprint('PRO_PLUS') });
    expect(body.subscriptions[0].status).toBe('active');
    expect(JSON.stringify(body)).not.toContain('price_proplus');
  });
  it('fails closed for inactive prices', async () => {
    const base = fakeFetch();
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/stripe_subscriptions?')) return json([]);
      if (String(input).includes('/v1/prices/')) return json({ id: 'price_proplus', active: false });
      return base(input, init);
    });
    expect((await createPricingHandler(env, fetcher)(authRequest())).status).toBe(503);
  });
});

describe('customer portal handler', () => {
  it('uses the authenticated user association and a controlled return URL', async () => {
    const fetcher = fakeFetch();
    expect((await createPortalHandler(env, fetcher)(authRequest({ customer: 'cus_attacker' }))).status).toBe(200);
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith('/v1/billing_portal/sessions'));
    const body = new URLSearchParams(String(call?.[1]?.body));
    expect(body.get('customer')).toBe('cus_fixture');
    expect(body.get('return_url')).toBe('https://app.watchtdtv.com/account?section=billing');
  });
  it('rejects unauthenticated callers', async () => {
    expect((await createPortalHandler(env, fakeFetch())(new Request('https://fixture.local', { method: 'POST' }))).status).toBe(401);
  });
  it('does not open a portal if the caller has no associated customer', async () => {
    const base = fakeFetch();
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) =>
      String(input).includes('/stripe_customers?') ? json([]) : base(input, init));
    expect((await createPortalHandler(env, fetcher)(authRequest())).status).toBe(404);
  });
});

describe('reconciliation handler', () => {
  it.each([
    ['active', true, true], ['active', false, false], ['past_due', false, false],
    ['canceled', true, false], ['trialing', false, true]
  ])('synchronizes %s paid=%s as entitled=%s', async (status, paid, entitled) => {
    const fetcher = fakeFetch(status, paid);
    expect((await createReconcileHandler(env, fetcher)(authRequest({ userId: 'other-user' }))).status).toBe(200);
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith('/rpc/stripe_apply_sync'));
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body.p_user_id).toBe(userId);
    expect(body.p_livemode).toBe(false);
    expect(body.p_subscriptions[0].customer).toBe('cus_fixture');
    expect(body.p_subscriptions[0].entitled).toBe(entitled);
  });
  it('rejects unauthenticated callers', async () => {
    expect((await createReconcileHandler(env, fakeFetch())(new Request('https://fixture.local', { method: 'POST' }))).status).toBe(401);
  });
});

describe('webhook handler', () => {
  const event = JSON.stringify({ id: 'evt_fixture', type: 'invoice.paid', created: 1700000000,
    livemode: false, data: { object: { customer: 'cus_fixture' } } });
  function signed(body: string) {
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', envValues.STRIPE_WEBHOOK_SECRET).update(`${timestamp}.${body}`).digest('hex');
    return new Request('https://fixture.local', { method: 'POST', body,
      headers: { 'stripe-signature': `t=${timestamp},v1=${signature}` } });
  }
  it('rejects unsigned payloads before any database or Stripe call', async () => {
    const fetcher = fakeFetch();
    expect((await createWebhookHandler(env, fetcher)(new Request('https://fixture.local', { method: 'POST', body: event }))).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });

  describe('missing webhook configuration', () => {
    it('rejects webhook and checkout before any upstream call', async () => {
      const fetcher = fakeFetch('none');
      const missingSecret = {
        get: (name: string) => name === 'STRIPE_WEBHOOK_SECRET' ? undefined : env.get(name)
      };
      const checkout = await createCheckoutHandler(missingSecret, fetcher)(authRequest({ tier: 'PRO_PLUS' }));
      const webhook = await createWebhookHandler(missingSecret, fetcher)(
        new Request('https://fixture.local', { method: 'POST', body: '{}' })
      );
      expect(checkout.status).toBe(503);
      expect(webhook.status).toBe(503);
      expect(fetcher).not.toHaveBeenCalled();
    });
  });
  it('verifies raw bytes and atomically requests event synchronization', async () => {
    const fetcher = fakeFetch();
    expect((await createWebhookHandler(env, fetcher)(signed(event))).status).toBe(200);
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith('/rpc/stripe_apply_sync'));
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body.p_event.id).toBe('evt_fixture');
    expect(body.p_event.customer).toBe('cus_fixture');
    expect(body.p_source).toBe('webhook');
  });
  it('rejects a signed live event on a sandbox backend before database access', async () => {
    const fetcher = fakeFetch();
    const body = JSON.stringify({ id: 'evt_fixture', type: 'invoice.paid', created: 1700000000,
      livemode: true, data: { object: { customer: 'cus_fixture' } } });
    expect((await createWebhookHandler(env, fetcher)(signed(body))).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    'checkout.session.completed', 'checkout.session.async_payment_succeeded',
    'checkout.session.async_payment_failed', 'customer.subscription.created',
    'customer.subscription.updated', 'customer.subscription.deleted', 'invoice.paid',
    'invoice.payment_failed', 'invoice.payment_action_required'
  ])('reconciles a verified %s event', async (type) => {
    const fetcher = fakeFetch();
    const body = JSON.stringify({ id: 'evt_fixture', type, created: 1700000000,
      livemode: false, data: { object: { customer: 'cus_fixture' } } });
    expect((await createWebhookHandler(env, fetcher)(signed(body))).status).toBe(200);
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/rpc/stripe_apply_sync'))).toBe(true);
  });
});
