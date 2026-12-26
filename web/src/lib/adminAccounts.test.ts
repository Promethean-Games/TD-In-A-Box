import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));
import { listVenues, listVenueManagers } from './adminAccounts';

describe('venue directory RPCs', () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it('passes filters and account selection to trusted directory RPCs', async () => {
    rpc.mockResolvedValue({ data: { rows: [], total: 0 }, error: null });
    await listVenues(2, 'hall');
    expect(rpc).toHaveBeenLastCalledWith('admin_list_venues', { p_page: 2, p_search: 'hall' });
    await listVenueManagers(0, '', 'manager');
    expect(rpc).toHaveBeenLastCalledWith('admin_list_venue_managers', { p_page: 0, p_search: '', p_user_id: 'manager' });
  });

  it('fails closed on errors or invalid directory responses', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Trusted platform administrator required.' } });
    await expect(listVenues(0, '')).rejects.toThrow('Trusted platform administrator required.');
    rpc.mockResolvedValueOnce({ data: { rows: null, total: 0 }, error: null });
    await expect(listVenueManagers(0, '')).rejects.toThrow('Invalid directory response.');
  });
});
