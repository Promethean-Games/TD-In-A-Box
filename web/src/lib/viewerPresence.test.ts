import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), effect: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: mocks.effect
}));

import { listAdminViewers, useReportViewerPresence } from './viewerPresence';

describe('viewer presence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('crypto', { randomUUID: () => '11111111-1111-4111-8111-111111111111' });
    mocks.rpc.mockReset();
    mocks.effect.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('only reports active playback and removes the session after an in-flight report', async () => {
    useReportViewerPresence('broadcast', 'relay', false);
    expect(mocks.effect.mock.calls[0][0]()).toBeUndefined();
    expect(mocks.rpc).not.toHaveBeenCalled();

    let resolveReport!: (value: { error: null }) => void;
    mocks.rpc.mockImplementationOnce(() => new Promise((resolve) => { resolveReport = resolve; }))
      .mockResolvedValue({ error: null });
    useReportViewerPresence('broadcast', 'relay', true);
    const cleanup = mocks.effect.mock.calls[1][0]();
    await Promise.resolve();
    expect(mocks.rpc).toHaveBeenCalledWith('report_tdtv_viewer_presence', {
      p_session_id: '11111111-1111-4111-8111-111111111111',
      p_broadcast_id: 'broadcast', p_relay_session_id: 'relay', p_watching: true
    });
    cleanup();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    resolveReport({ error: null });
    await vi.waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2));
    expect(mocks.rpc.mock.calls[1][1].p_watching).toBe(false);
  });

  it('rejects unavailable or malformed admin responses rather than reporting zero', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'denied' } })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: [], error: null });
    await expect(listAdminViewers()).rejects.toThrow('denied');
    await expect(listAdminViewers()).rejects.toThrow('Invalid viewer presence response');
    await expect(listAdminViewers()).resolves.toEqual([]);
  });
});
