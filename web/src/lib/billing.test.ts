import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openBilling } from './billing';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke } } }));

describe('billing', () => {
  beforeEach(() => invoke.mockReset());

  it('reports disabled checkout without inventing success', async () => {
    invoke.mockResolvedValue({ data: null, error: { context: new Response('{"error":"Checkout is disabled."}', { status: 503 }) } });
    await expect(openBilling('create-checkout-session', 'PRO_PLUS')).rejects.toThrow('currently unavailable');
    expect(invoke).toHaveBeenCalledWith('create-checkout-session', { body: { tier: 'PRO_PLUS' } });
  });

  it('rejects insecure billing destinations', async () => {
    invoke.mockResolvedValue({ data: { url: 'http://example.invalid' }, error: null });
    await expect(openBilling('create-checkout-session', 'PRO_PLUS')).rejects.toThrow('unsafe destination');
  });
});
