import { beforeEach, describe, expect, it, vi } from 'vitest';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('./supabase', () => ({ supabase: { rpc } }));
import { listAdminTournamentCameraCounts } from './adminDashboard';

describe('admin camera counts', () => {
  beforeEach(() => rpc.mockReset());

  it('fills in zero only for missing tournaments in a successful response', async () => {
    rpc.mockResolvedValue({ data: [{ tournament_id: 'a', camera_count: 2 }], error: null });
    await expect(listAdminTournamentCameraCounts(['a', 'b'])).resolves.toEqual({ a: 2, b: 0 });
    expect(rpc).toHaveBeenCalledWith('admin_tournament_camera_counts', { p_tournament_ids: ['a', 'b'] });
  });

  it('surfaces server errors and malformed responses', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'denied' } });
    await expect(listAdminTournamentCameraCounts(['a'])).rejects.toThrow('denied');
    rpc.mockResolvedValueOnce({ data: [{ tournament_id: 'a', camera_count: -1 }], error: null });
    await expect(listAdminTournamentCameraCounts(['a'])).rejects.toThrow('invalid response');
  });
});
