import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openBilling } from './billing';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke } } }));

describe('billing', () => {
  const offer = { tier: 'PRO_PLUS' as const, currency: 'usd', unitAmount: 999,
    interval: 'month' as const, intervalCount: 1, fingerprint: 'a'.repeat(64) };
  beforeEach(() => invoke.mockReset());

  it('reports disabled checkout without inventing success', async () => {
    invoke.mockResolvedValue({ data: null, error: { context: new Response('{"error":"Checkout is disabled."}', { status: 503 }) } });
    await expect(openBilling('create-checkout-session', offer)).rejects.toThrow('currently unavailable');
    expect(invoke).toHaveBeenCalledWith('create-checkout-session', { body: { tier: 'PRO_PLUS', offerFingerprint: 'a'.repeat(64), page: 'account', feature: 'pricing' } });
  });

  it('rejects insecure billing destinations', async () => {
    invoke.mockResolvedValue({ data: { url: 'http://example.invalid' }, error: null });
    await expect(openBilling('create-checkout-session', offer)).rejects.toThrow('unsafe destination');
  });
});
