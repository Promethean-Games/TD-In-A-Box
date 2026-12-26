import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, functions: { invoke } } }));

import { listDirectors, sendDirectorPasswordReset, setDirectorComplimentaryTier, type AdminDirector } from './adminDirectors';

const director: AdminDirector = {
  id: 'director-id', name: 'Director', email: 'td@example.com', username: 'director',
  status: 'ACTIVE', tier: 'PRO_PLUS', complimentaryTier: 'PRO', paidTier: 'PRO_PLUS', billingReady: true, isVisitor: false,
  isVenueManager: false, managedDirector: true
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

describe('director password reset emails', () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it('invokes the trusted reset function by director id and reports its email', async () => {
    invoke.mockResolvedValue({ data: { success: true, email: 'td@example.com' }, error: null });
    await expect(sendDirectorPasswordReset(director.id)).resolves.toBe('td@example.com');
    expect(invoke).toHaveBeenCalledWith('admin-director-password-reset', { body: { userId: director.id } });
  });

  describe('director affiliation directory', () => {
    beforeEach(() => { vi.resetAllMocks(); });

    it('lists manager affiliations without treating them as manageable TD access', async () => {
      rpc.mockResolvedValueOnce({ data: { total: 1, rows: [{
        id: 'manager', name: 'Manager', email: 'manager@example.invalid', username: 'manager',
        status: 'ACTIVE', tier: 'VENUE', managed_director: false, is_venue_manager: true, is_visitor: true
      }] }, error: null });
      const result = await listDirectors(0, '', 'manager');
      expect(result.rows[0]).toMatchObject({ isVisitor: true, isVenueManager: true, managedDirector: false, billingReady: false });
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenCalledWith('admin_list_director_affiliations', { p_page: 0, p_search: '', p_user_id: 'manager' });
    });

    it('loads access tiers only for accounts with independently authorized TD access', async () => {
      rpc.mockResolvedValueOnce({ data: { total: 1, rows: [{
        id: 'user', name: 'User', email: 'user@example.invalid', username: 'user',
        status: 'ACTIVE', tier: 'BASIC', managed_director: true, is_venue_manager: false, is_visitor: true
      }] }, error: null }).mockResolvedValueOnce({ data: [{
        user_id: 'user', complimentary_tier: 'BASIC', paid_tier: 'BASIC', billing_ready: true
      }], error: null });
      expect((await listDirectors(0, '')).rows[0]).toMatchObject({ managedDirector: true, billingReady: true });
      expect(rpc).toHaveBeenLastCalledWith('admin_director_tier_details', { p_user_ids: ['user'] });
    });
  });

  it('surfaces server errors and does not report uncertain responses as successful', async () => {
    invoke.mockResolvedValue({ data: null, error: { message: 'forbidden' } });
    await expect(sendDirectorPasswordReset(director.id)).rejects.toThrow('Unable to contact');
    invoke.mockResolvedValue({ data: { success: false }, error: null });
    await expect(sendDirectorPasswordReset(director.id)).rejects.toThrow('not confirmed');
  });
});
