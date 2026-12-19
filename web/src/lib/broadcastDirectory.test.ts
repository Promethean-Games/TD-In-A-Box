import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: { rpc: mocks.rpc }
}));

import {
  clearOwnedTdtvBroadcasts,
  endTdtvBroadcast,
  getOwnedTdtvBroadcastByTournamentId,
  goLiveTdtvBroadcast,
  refreshOwnedTdtvBroadcasts,
  refreshTdtvBroadcastDirectory,
  subscribeToTdtvBroadcastDirectoryRefresh
} from './broadcastDirectory';

const row = (tournament: string, status: string, id: string, session: string) => ({
  broadcast_id: id,
  relay_session_id: session,
  tournament_id: tournament,
  channel_id: 'channel-1',
  title: tournament,
  status,
  updated_at: '2026-12-19T12:00:00Z'
});

describe('TDTV directory refresh notifications', () => {
  it('only signals recovery after a successful public directory refresh', async () => {
    vi.stubGlobal('window', new EventTarget());
    const onRefresh = vi.fn();
    const unsubscribe = subscribeToTdtvBroadcastDirectoryRefresh(onRefresh);
    try {
      clearOwnedTdtvBroadcasts();
      expect(onRefresh).not.toHaveBeenCalled();
      mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'unavailable' } });
      await expect(refreshTdtvBroadcastDirectory()).rejects.toThrow('unavailable');
      expect(onRefresh).not.toHaveBeenCalled();
      mocks.rpc.mockResolvedValueOnce({ data: [], error: null });
      await refreshTdtvBroadcastDirectory();
      expect(onRefresh).toHaveBeenCalledTimes(1);
      unsubscribe();
      mocks.rpc.mockResolvedValueOnce({ data: [], error: null });
      await refreshTdtvBroadcastDirectory();
      expect(onRefresh).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      vi.unstubAllGlobals();
    }
  });
});

describe('TDTV channel handoff', () => {
  beforeEach(() => {
    clearOwnedTdtvBroadcasts();
    mocks.rpc.mockReset();
  });

  it('keeps tournament history distinct and targets the requested broadcast session', async () => {
    const old = row('old', 'ENDED', 'old-id', 'old-session');
    const current = row('current', 'LIVE', 'new-id', 'new-session');
    mocks.rpc.mockResolvedValueOnce({ data: [old, current], error: null });
    await refreshOwnedTdtvBroadcasts();
    expect(getOwnedTdtvBroadcastByTournamentId('old')?.broadcastId).toBe('old-id');
    expect(getOwnedTdtvBroadcastByTournamentId('current')?.broadcastId).toBe('new-id');
    await expect(endTdtvBroadcast('channel-1', 'old-id')).rejects.toThrow('replaced or ended');
    mocks.rpc.mockResolvedValueOnce({ data: [{ ...current, status: 'ENDED' }], error: null });
    await endTdtvBroadcast('channel-1', 'new-id');
    expect(mocks.rpc).toHaveBeenLastCalledWith('update_tdtv_broadcast_session', {
      p_broadcast_id: 'new-id',
      p_relay_session_id: 'new-session',
      p_channel_id: 'channel-1',
      p_status: 'ENDED',
      p_expected_updated_at: current.updated_at
    });
  });

  it('marks a replaced owned broadcast ended and retains the returned live session', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [row('old', 'LIVE', 'old-id', 'old-session')], error: null });
    await refreshOwnedTdtvBroadcasts();
    mocks.rpc.mockResolvedValueOnce({ data: [row('new', 'LIVE', 'new-id', 'new-session')], error: null });
    const live = await goLiveTdtvBroadcast({
      tournamentId: 'new',
      channelId: 'channel-1',
      channelNumber: '1',
      tournamentName: 'new',
      venueName: '',
      format: 'Tournament',
      scheduledStart: '2026-12-19T12:00:00Z',
      timeZone: 'UTC',
      status: 'LIVE',
      publicInfo: {}
    });
    expect(live.relaySessionId).toBe('new-session');
    expect(getOwnedTdtvBroadcastByTournamentId('old')?.status).toBe('ENDED');
    expect(getOwnedTdtvBroadcastByTournamentId('new')?.broadcastId).toBe('new-id');
    expect(mocks.rpc).toHaveBeenLastCalledWith('go_live_tdtv_broadcast', expect.any(Object));
  });
});
