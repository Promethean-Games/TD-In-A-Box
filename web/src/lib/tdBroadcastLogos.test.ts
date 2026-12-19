import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  storageFrom: vi.fn(),
  validate: vi.fn()
}));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: mocks.rpc, from: mocks.from, storage: { from: mocks.storageFrom } } }));
vi.mock('@/lib/platformBroadcastOverlays', () => ({ validateBroadcastOverlayFile: mocks.validate }));

import { getPublishedTdLogos, getTdLogoDefaults, initializeTournamentLogos, saveTdLogos, uploadTdLogo } from './tdBroadcastLogos';

describe('TD broadcast logo persistence', () => {
  const logos = { top_center_path: 'owner/top.png', bottom_right_path: null };
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('initializes a tournament using the server snapshot and fetches published logos separately', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [logos], error: null }).mockResolvedValueOnce({ data: [logos], error: null });
    await expect(initializeTournamentLogos('one')).resolves.toEqual(logos);
    await expect(getPublishedTdLogos('broadcast')).resolves.toEqual(logos);
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'initialize_td_broadcast_logos', { p_tournament_id: 'one' });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'get_tdtv_broadcast_logos', { p_broadcast_id: 'broadcast' });
  });

  it('returns empty defaults for a new director and saves a tournament independently', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    const eq = vi.fn().mockReturnThis();
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mocks.from.mockReturnValue({ select: () => ({ eq }), upsert });
    eq.mockReturnValue({ eq: () => ({ maybeSingle }) });
    await expect(getTdLogoDefaults('director')).resolves.toEqual({ top_center_path: null, bottom_right_path: null });
    await saveTdLogos('director', 'one', logos);
    expect(upsert).toHaveBeenCalledWith(
      { owner_id: 'director', tournament_id: 'one', ...logos }, { onConflict: 'owner_id,tournament_id' }
    );
  });

  it('surfaces failed initialization and upload errors instead of claiming success', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'denied' } });
    await expect(initializeTournamentLogos('one')).rejects.toThrow('denied');
    mocks.validate.mockResolvedValue(undefined);
    const upload = vi.fn().mockResolvedValue({ error: { message: 'storage denied' } });
    mocks.storageFrom.mockReturnValue({ upload });
    vi.stubGlobal('crypto', { randomUUID: () => '11111111-1111-4111-8111-111111111111' });
    try {
      await expect(uploadTdLogo('director', { type: 'image/png' } as File)).rejects.toThrow('storage denied');
      expect(upload).toHaveBeenCalledWith(
        'director/11111111-1111-4111-8111-111111111111.png', expect.anything(), expect.any(Object)
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
