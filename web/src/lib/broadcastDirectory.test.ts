import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: { rpc: mocks.rpc }
}));

import {
  clearOwnedTdtvBroadcasts,
  assignAdminBroadcastChannel,
  endTdtvBroadcast,
  getOwnedTdtvBroadcastByTournamentId,
  getTdtvBroadcastByChannelId,
  goLiveTdtvBroadcast,
  listMyTdtvChannels,
  publishTdtvBroadcast,
  resolveTdtvChannel,
  refreshOwnedTdtvBroadcasts,
  refreshTdtvBroadcastDirectory,
  sendTdtvBroadcastHeartbeat,
  subscribeToTdtvBroadcastDirectoryRefresh
} from './broadcastDirectory';
import { getBroadcastPublications } from './broadcast';

const row = (tournament: string, status: string, id: string, session: string) => ({
  broadcast_id: id,
  relay_session_id: session,
  tournament_id: tournament,
  channel_id: 'channel-1',
  channel_number: '1001',
  title: tournament,
  status,
  updated_at: '2026-12-19T12:00:00Z'
});

const resolved = { channel_id: 'channel-1', channel_number: '1001', channel_type: 'TD', owner_id: 'owner' };
const input = {
  tournamentId: 'new', channelId: 'browser-channel', channelNumber: '1000',
  tournamentName: 'new', venueName: '', format: 'Tournament', scheduledStart: null,
  timeZone: 'UTC', status: 'LIVE' as const, publicInfo: {}
};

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

  it('aborts a stalled heartbeat request so recovery can retry', async () => {
    vi.useFakeTimers();
    try {
      const abortSignal = vi.fn((signal: AbortSignal) => new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve({ error: { message: 'request aborted' } }));
      }));
      mocks.rpc.mockReturnValueOnce({ abortSignal });
      const request = sendTdtvBroadcastHeartbeat('channel-1', 'broadcast', 'relay');
      const result = expect(request).rejects.toThrow('request aborted');
      await vi.advanceTimersByTimeAsync(10000);
      await result;
      expect(abortSignal).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('makes city and state from public broadcast information available to visitors', async () => {
    const listing = {
      ...row('event', 'LIVE', 'event-id', 'event-session'),
      venue_name: 'Pool Hall',
      format: '9 Ball',
      public_info: { location: 'Austin, Texas' }
    };
    mocks.rpc.mockResolvedValueOnce({ data: [listing], error: null });
    await refreshTdtvBroadcastDirectory();
    expect(getBroadcastPublications(true).find((entry) => entry.broadcastId === 'event-id')).toMatchObject({
      venue: 'Pool Hall',
      location: 'Austin, Texas',
      format: '9 Ball'
    });
  });

  it('maps public camera availability and treats missing values as unavailable', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [{ ...row('event', 'LIVE', 'event-id', 'event-session'), camera_available: true }], error: null });
    await refreshTdtvBroadcastDirectory();
    expect(getTdtvBroadcastByChannelId('channel-1')?.cameraAvailable).toBe(true);
    mocks.rpc.mockResolvedValueOnce({ data: [row('event', 'LIVE', 'event-id', 'event-session')], error: null });
    await refreshTdtvBroadcastDirectory();
    expect(getTdtvBroadcastByChannelId('channel-1')?.cameraAvailable).toBe(false);
  });

  it('hides previously available cameras when the directory cannot be refreshed', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [{ ...row('event', 'LIVE', 'event-id', 'event-session'), camera_available: true }], error: null });
    await refreshTdtvBroadcastDirectory();
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    await expect(refreshTdtvBroadcastDirectory()).rejects.toThrow('offline');
    expect(getTdtvBroadcastByChannelId('channel-1')?.cameraAvailable).toBe(false);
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
    mocks.rpc.mockResolvedValueOnce({ data: resolved, error: null });
    mocks.rpc.mockResolvedValueOnce({ data: [row('new', 'LIVE', 'new-id', 'new-session')], error: null });
    const live = await goLiveTdtvBroadcast(input);
    expect(live.relaySessionId).toBe('new-session');
    expect(getOwnedTdtvBroadcastByTournamentId('old')?.status).toBe('ENDED');
    expect(getOwnedTdtvBroadcastByTournamentId('new')?.broadcastId).toBe('new-id');
    expect(mocks.rpc).toHaveBeenCalledWith('resolve_tdtv_channel', {
      p_channel_id: 'browser-channel', p_channel_number: null, p_tournament_id: 'new'
    });
    expect(mocks.rpc).toHaveBeenLastCalledWith('go_live_tdtv_broadcast', {
      p_payload: expect.objectContaining({ channel_id: 'channel-1', channel_number: '1001' })
    });
  });

  it.each([
    ['standard', undefined],
    ['standalone', { reuseStandaloneSession: true }]
  ] as const)('uses the server assignment for %s go-live', async (_label, options) => {
    mocks.rpc.mockResolvedValueOnce({ data: resolved, error: null });
    mocks.rpc.mockResolvedValueOnce({ data: row('new', 'LIVE', 'new-id', 'new-session'), error: null });
    await goLiveTdtvBroadcast(input, options);
    expect(mocks.rpc).toHaveBeenLastCalledWith(
      options ? 'go_live_standalone_match' : 'go_live_tdtv_broadcast',
      { p_payload: expect.objectContaining({ channel_id: 'channel-1', channel_number: '1001' }) }
    );
  });

  it('resolves a scheduled publication before publishing and retains server-returned identity', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: resolved, error: null });
    mocks.rpc.mockResolvedValueOnce({ data: row('new', 'SCHEDULED', 'new-id', 'new-session'), error: null });
    mocks.rpc.mockResolvedValueOnce({ data: [row('new', 'SCHEDULED', 'new-id', 'new-session')], error: null });
    const result = await publishTdtvBroadcast(input);
    expect(result.channelId).toBe('channel-1');
    expect(mocks.rpc).toHaveBeenCalledWith('publish_tdtv_broadcast', {
      p_payload: expect.objectContaining({ channel_id: 'channel-1', channel_number: '1001' })
    });
  });

  it.each([
    null, [], {}, { ...resolved, channel_number: '00' }, { ...resolved, channel_number: 'bad' },
    { ...resolved, channel_type: 'NETWORK' }, { ...resolved, owner_id: '' }
  ])('refuses invalid resolver results and never publishes: %j', async (data) => {
    mocks.rpc.mockResolvedValueOnce({ data, error: null });
    await expect(goLiveTdtvBroadcast(input)).rejects.toThrow('invalid assignment');
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('fails closed on resolver errors and supports retry without browser hints', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'ambiguous ownership' } });
    await expect(resolveTdtvChannel('new')).rejects.toThrow('ambiguous ownership');
    mocks.rpc.mockResolvedValueOnce({ data: resolved, error: null });
    await expect(resolveTdtvChannel('new')).resolves.toMatchObject({ channelId: 'channel-1' });
    expect(mocks.rpc).toHaveBeenLastCalledWith('resolve_tdtv_channel', {
      p_channel_id: null, p_channel_number: null, p_tournament_id: 'new'
    });
  });

  it('passes an explicitly chosen existing ID only, and preserves legacy/admin-assigned numbers', async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: { channel_id: 'assigned', channel_number: '0017', channel_type: 'LEGACY', owner_id: 'owner' }, error: null
    });
    mocks.rpc.mockResolvedValueOnce({
      data: { ...row('new', 'LIVE', 'new-id', 'new-session'), channel_id: 'assigned', channel_number: '0017' },
      error: null
    });
    await goLiveTdtvBroadcast({ ...input, channelId: 'assigned' });
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'resolve_tdtv_channel', {
      p_channel_id: 'assigned', p_channel_number: null, p_tournament_id: 'new'
    });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'go_live_tdtv_broadcast', {
      p_payload: expect.objectContaining({ channel_id: 'assigned', channel_number: '0017' })
    });
  });

  it('lists only valid authenticated channel assignments with their original text numbers', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [resolved, {
      channel_id: 'legacy', channel_number: '0017', channel_type: 'LEGACY', owner_id: 'owner'
    }], error: null });
    await expect(listMyTdtvChannels()).resolves.toEqual([
      { channelId: 'channel-1', channelNumber: '1001', channelType: 'TD', ownerId: 'owner' },
      { channelId: 'legacy', channelNumber: '0017', channelType: 'LEGACY', ownerId: 'owner' }
    ]);
    expect(mocks.rpc).toHaveBeenCalledWith('list_my_tdtv_channels');
  });

  it.each([null, {}, [{ ...resolved, channel_number: '00' }], [resolved, resolved]])(
    'rejects malformed or duplicate channel lists: %j', async (data) => {
      mocks.rpc.mockResolvedValueOnce({ data, error: null });
      await expect(listMyTdtvChannels()).rejects.toThrow();
    }
  );

  it('surfaces channel-list authorization and network errors', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'not authorized' } });
    await expect(listMyTdtvChannels()).rejects.toThrow('not authorized');
  });

  it.each(['publish', 'live', 'standalone'] as const)(
    'revalidates the selected channel ID for %s publication', async (kind) => {
      mocks.rpc.mockResolvedValueOnce({ data: resolved, error: null });
      mocks.rpc.mockResolvedValueOnce({ data: row('new', kind === 'publish' ? 'SCHEDULED' : 'LIVE', 'id', 'session'), error: null });
      if (kind === 'publish') {
        mocks.rpc.mockResolvedValueOnce({ data: [row('new', 'SCHEDULED', 'id', 'session')], error: null });
        await publishTdtvBroadcast({ ...input, channelId: 'channel-1' });
      } else {
        await goLiveTdtvBroadcast({ ...input, channelId: 'channel-1' }, { reuseStandaloneSession: kind === 'standalone' });
      }
      expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'resolve_tdtv_channel', {
        p_channel_id: 'channel-1', p_channel_number: null, p_tournament_id: 'new'
      });
    }
  );

  it('uses the authoritative tournament assignment when it supersedes the selected ID', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: resolved, error: null });
    mocks.rpc.mockResolvedValueOnce({ data: row('new', 'LIVE', 'id', 'session'), error: null });
    await goLiveTdtvBroadcast({ ...input, channelId: 'other-assigned-channel' });
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'resolve_tdtv_channel', {
      p_channel_id: 'other-assigned-channel', p_channel_number: null, p_tournament_id: 'new'
    });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'go_live_tdtv_broadcast', {
      p_payload: expect.objectContaining({ channel_id: 'channel-1', channel_number: '1001' })
    });
  });

  it.each(['publish', 'live'] as const)('rejects a missing selected ID before %s', async (kind) => {
    await expect(kind === 'publish'
      ? publishTdtvBroadcast({ ...input, channelId: '' })
      : goLiveTdtvBroadcast({ ...input, channelId: '' })).rejects.toThrow('Select a TDTV channel');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(['publish', 'live'] as const)('stops %s when selected channel revalidation fails', async (kind) => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'not authorized' } });
    await expect(kind === 'publish' ? publishTdtvBroadcast(input) : goLiveTdtvBroadcast(input))
      .rejects.toThrow('not authorized');
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith('resolve_tdtv_channel', {
      p_channel_id: 'browser-channel', p_channel_number: null, p_tournament_id: 'new'
    });
  });

  it('does not present a missing public channel number as the lobby', async () => {
    const listing = row('event', 'LIVE', 'event-id', 'event-session');
    mocks.rpc.mockResolvedValueOnce({ data: [{ ...listing, channel_number: undefined }], error: null });
    await refreshTdtvBroadcastDirectory();
    expect(getTdtvBroadcastByChannelId('channel-1')?.channelNumber).toBe('');
  });

  it('refreshes an owner’s assignment when the public directory changes', async () => {
    const original = row('owned', 'STANDBY', 'broadcast-id', 'session');
    mocks.rpc.mockResolvedValueOnce({ data: [original], error: null });
    await refreshOwnedTdtvBroadcasts();
    const moved = { ...original, channel_id: 'channel-2', channel_number: '02', updated_at: '2026-12-19T13:00:00Z' };
    mocks.rpc.mockResolvedValueOnce({ data: [moved], error: null });
    mocks.rpc.mockResolvedValueOnce({ data: [{ ...moved, admin_assigned_channel: true }], error: null });
    await refreshTdtvBroadcastDirectory();
    expect(getOwnedTdtvBroadcastByTournamentId('owned')).toMatchObject({
      channelId: 'channel-2', channelNumber: '02', adminAssignedChannel: true
    });
  });

  it('uses the trusted assignment RPC and surfaces failures', async () => {
    mocks.rpc.mockResolvedValueOnce({ error: { message: 'channel occupied' } });
    await expect(assignAdminBroadcastChannel('broadcast-id', 'channel-2', '02', 'timestamp'))
      .rejects.toThrow('channel occupied');
    expect(mocks.rpc).toHaveBeenLastCalledWith('admin_assign_tdtv_broadcast', {
      p_broadcast_id: 'broadcast-id', p_channel_id: 'channel-2',
      p_channel_number: '02', p_expected_updated_at: 'timestamp'
    });
    mocks.rpc.mockResolvedValueOnce({ error: null });
    mocks.rpc.mockResolvedValueOnce({ error: { message: 'offline' } });
    await expect(assignAdminBroadcastChannel('broadcast-id', 'channel-2', '02', 'timestamp'))
      .rejects.toThrow('assignment was saved, but the directory could not be refreshed');
  });
});
