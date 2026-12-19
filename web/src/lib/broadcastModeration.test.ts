import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), channel: vi.fn(), ice: vi.fn(), getEntry: vi.fn(), subscribe: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: { rpc: mocks.rpc, channel: mocks.channel }
}));
vi.mock('@/lib/turnIce', () => ({ getTemporaryIceConfiguration: mocks.ice }));
vi.mock('@/lib/broadcastDirectory', () => ({
  getTdtvBroadcastByChannelId: mocks.getEntry,
  subscribeToTdtvBroadcastDirectory: mocks.subscribe,
  getTdtvBroadcastDirectory: () => []
}));

import { createHostChannelRelay } from './liveRelay';
import { getPublishedBroadcastLiveStream, publishBroadcastLiveStream } from './broadcast';
import { authorizeLiveBroadcast, clearLiveBroadcastAuthorization } from './broadcastModeration';

describe('broadcast moderation authorization', () => {
  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    mocks.rpc.mockReset().mockResolvedValue({ data: true, error: null });
    mocks.channel.mockReset();
    mocks.ice.mockReset().mockResolvedValue({ iceServers: [] });
    mocks.getEntry.mockReset().mockReturnValue(null);
    mocks.subscribe.mockReset().mockReturnValue(() => undefined);
  });
  afterEach(() => {
    clearLiveBroadcastAuthorization('channel-test');
    publishBroadcastLiveStream('channel-test', null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('does not open signaling when initial authorization is denied', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: false, error: null });
    const stream = {} as MediaStream;
    await expect(createHostChannelRelay('channel-test', 'broadcast-test', 'session-test', stream)).rejects.toThrow('denied');
    expect(mocks.channel).not.toHaveBeenCalled();
  });

  it('fails closed on denial, errors, and authorization timeout', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(authorizeLiveBroadcast('channel-test', 'broadcast-test', 'session-test')).rejects.toThrow('denied');
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'unavailable' } });
    await expect(authorizeLiveBroadcast('channel-test', 'broadcast-test', 'session-test')).rejects.toThrow('denied');
    vi.useFakeTimers();
    mocks.rpc.mockReturnValueOnce(new Promise(() => undefined));
    const request = authorizeLiveBroadcast('channel-test', 'broadcast-test', 'session-test');
    const assertion = expect(request).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(5000);
    await assertion;
  });

  it('reauthorizes viewers and closes peers and local access after a revoked poll', async () => {
    let receiver: ((message: { payload: unknown }) => void) | undefined;
    const channel = {
      subscribe: (callback: (status: string) => void) => callback('SUBSCRIBED'),
      on: (_type: string, _filter: unknown, callback: typeof receiver) => { receiver = callback; return channel; },
      send: vi.fn().mockResolvedValue('ok'),
      unsubscribe: vi.fn().mockResolvedValue('ok')
    };
    mocks.channel.mockReturnValue(channel);
    const peers: Array<{ close: ReturnType<typeof vi.fn> }> = [];
    class FakePeer {
      connectionState = 'new';
      localDescription = { type: 'offer', toJSON: () => ({ type: 'offer', sdp: 'x' }) };
      close = vi.fn();
      addTrack = vi.fn();
      createOffer = vi.fn().mockResolvedValue({ type: 'offer', sdp: 'x' });
      setLocalDescription = vi.fn().mockResolvedValue(undefined);
      constructor() { peers.push(this); }
    }
    vi.stubGlobal('RTCPeerConnection', FakePeer);
    const stream = { getVideoTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;
    publishBroadcastLiveStream('channel-test', stream);
    expect(getPublishedBroadcastLiveStream('channel-test')).toBeNull();
    vi.useFakeTimers();
    const relay = await createHostChannelRelay('channel-test', 'broadcast-test', 'session-test', stream);
    expect(mocks.channel).toHaveBeenCalledWith(
      'tdiab-live-relay-channel-test-session-test',
      expect.any(Object)
    );
    expect(mocks.rpc).toHaveBeenCalledWith('authorize_tdtv_live_relay_session', {
      p_channel_id: 'channel-test',
      p_broadcast_id: 'broadcast-test',
      p_relay_session_id: 'session-test'
    });
    expect(getPublishedBroadcastLiveStream('channel-test')).toBe(stream);
    receiver?.({ payload: { type: 'viewer-ready', viewerId: 'viewer-1' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(peers).toHaveLength(1);
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(peers[0].close).toHaveBeenCalled();
    expect(getPublishedBroadcastLiveStream('channel-test')).toBeNull();
    receiver?.({ payload: { type: 'viewer-ready', viewerId: 'viewer-2' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(peers).toHaveLength(1);
    await relay.stop();
  });

  it('immediately closes a relay when a different session takes over the channel', async () => {
    let onDirectoryChange: (() => void) | undefined;
    mocks.subscribe.mockImplementation((callback: () => void) => {
      onDirectoryChange = callback;
      return () => undefined;
    });
    const channel = {
      subscribe: (callback: (status: string) => void) => callback('SUBSCRIBED'),
      on: () => channel,
      send: vi.fn().mockResolvedValue('ok'),
      unsubscribe: vi.fn().mockResolvedValue('ok')
    };
    mocks.channel.mockReturnValue(channel);
    const relay = await createHostChannelRelay('channel-test', 'broadcast-test', 'session-test', {} as MediaStream);
    mocks.getEntry.mockReturnValue({ relaySessionId: 'replacement-session' });
    onDirectoryChange?.();
    await vi.waitFor(() => expect(channel.unsubscribe).toHaveBeenCalled());
    expect(channel.send).toHaveBeenCalledWith(expect.objectContaining({
      payload: expect.objectContaining({ type: 'host-stop' })
    }));
    await relay.stop();
  });
});
