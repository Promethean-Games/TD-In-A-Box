import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, functions: { invoke } } }));

import { sendDirectorPasswordReset, setDirectorComplimentaryTier, type AdminDirector } from './adminDirectors';

const director: AdminDirector = {
  id: 'director-id', name: 'Director', email: 'td@example.com', username: 'director',
  status: 'ACTIVE', tier: 'PRO_PLUS', complimentaryTier: 'PRO', paidTier: 'PRO_PLUS', billingReady: true
};

describe('director complimentary access changes', () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it('sends the reviewed complimentary and paid tiers to the trusted RPC', async () => {
    rpc.mockResolvedValue({ data: 'PRO_PLUS', error: null });
    expect(await setDirectorComplimentaryTier(director, 'BASIC')).toBe('PRO_PLUS');
    expect(rpc).toHaveBeenCalledWith('admin_set_director_complimentary_tier', {
      p_user_id: director.id, p_tier: 'BASIC', p_expected_tier: 'PRO', p_expected_paid_tier: 'PRO_PLUS'
    });
  });

  describe('director password reset emails', () => {
    beforeEach(() => { vi.resetAllMocks(); });

    it('invokes the trusted reset function by director id and reports its email', async () => {
      invoke.mockResolvedValue({ data: { success: true, email: 'td@example.com' }, error: null });
      await expect(sendDirectorPasswordReset(director.id)).resolves.toBe('td@example.com');
      expect(invoke).toHaveBeenCalledWith('admin-director-password-reset', { body: { userId: director.id } });
    });

    it('surfaces server errors and does not report uncertain responses as successful', async () => {
      invoke.mockResolvedValue({ data: null, error: { message: 'forbidden' } });
      await expect(sendDirectorPasswordReset(director.id)).rejects.toThrow('Unable to contact');
      invoke.mockResolvedValue({ data: { success: false }, error: null });
      await expect(sendDirectorPasswordReset(director.id)).rejects.toThrow('not confirmed');
    });
  });

  it('refuses to change access without verified billing', async () => {
    await expect(setDirectorComplimentaryTier({ ...director, paidTier: null, billingReady: false }, 'PRO'))
      .rejects.toThrow('Billing must be synchronized');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('surfaces stale or rejected updates', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Director access changed.' } });
    await expect(setDirectorComplimentaryTier(director, 'VENUE')).rejects.toThrow('Director access changed.');
  });
});
