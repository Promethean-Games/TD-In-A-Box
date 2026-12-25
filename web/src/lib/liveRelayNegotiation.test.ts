// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ channel: vi.fn(), ice: vi.fn(), authorize: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ isSupabaseConfigured: true, supabase: { channel: mocks.channel } }));
vi.mock('@/lib/turnIce', () => ({ getTemporaryIceConfiguration: mocks.ice }));
vi.mock('@/lib/broadcastModeration', () => ({
  authorizeLiveBroadcast: mocks.authorize, clearLiveBroadcastAuthorization: vi.fn(), markLiveBroadcastAuthorized: vi.fn()
}));
vi.mock('@/lib/broadcastDirectory', () => ({
  getTdtvBroadcastByChannelId: vi.fn(), subscribeToTdtvBroadcastDirectory: () => () => undefined
}));
import { createHostChannelRelay, createViewerChannelRelay } from './liveRelay';
import type { RelayHealth } from './relayHealth';

describe('shared WebRTC negotiation', () => {
  const listeners: Array<(message: { payload: unknown }) => void> = [];
  const sent: Array<{ type: string; viewerId?: string; payload?: unknown }> = [];
  const peers: TestPeer[] = [];
  class TestPeer {
    connectionState = 'new';
    iceConnectionState = 'new';
    signalingState = 'stable';
    localDescription: { type: string; toJSON: () => object } | null = null;
    remoteDescription: object | null = null;
    onicecandidate: ((event: { candidate: { toJSON: () => object } | null }) => void) | null = null;
    onconnectionstatechange: (() => void) | null = null;
    oniceconnectionstatechange: (() => void) | null = null;
    ontrack: (() => void) | null = null;
    addTrack = vi.fn();
    addTransceiver = vi.fn();
    addIceCandidate = vi.fn().mockResolvedValue(undefined);
    createOffer = vi.fn().mockResolvedValue({ type: 'offer', sdp: 'private-offer' });
    createAnswer = vi.fn().mockResolvedValue({ type: 'answer', sdp: 'private-answer' });
    getStats = vi.fn().mockResolvedValue(new Map());
    close = vi.fn();
    setLocalDescription = vi.fn(async (value: { type: string }) => {
      this.localDescription = { type: value.type, toJSON: () => value };
      this.signalingState = value.type === 'offer' ? 'have-local-offer' : 'stable';
    });
    setRemoteDescription = vi.fn(async (value: { type: string }) => {
      this.remoteDescription = value;
      this.signalingState = value.type === 'answer' ? 'stable' : 'have-remote-offer';
    });
    constructor() { peers.push(this); }
  }
  const channel = {
    subscribe: (callback: (status: string) => void) => callback('SUBSCRIBED'),
    on: (_type: string, _filter: unknown, callback: (message: { payload: unknown }) => void) => {
      listeners.push(callback); return channel;
    },
    send: vi.fn(async (message: { payload: { type: string; viewerId?: string; payload?: unknown } }) => {
      sent.push(message.payload);
      for (const listener of listeners) listener({ payload: message.payload });
      return 'ok';
    }),
    unsubscribe: vi.fn().mockResolvedValue('ok')
  };
  beforeEach(() => {
    listeners.length = 0;
    sent.length = 0;
    peers.length = 0;
    mocks.channel.mockReturnValue(channel);
    mocks.ice.mockResolvedValue({ iceServers: [], source: 'cloudflare-turn' });
    mocks.authorize.mockResolvedValue(undefined);
    vi.stubGlobal('RTCPeerConnection', TestPeer);
    vi.stubGlobal('RTCSessionDescription', class { constructor(value: object) { Object.assign(this, value); } });
    vi.stubGlobal('RTCIceCandidate', class { constructor(value: object) { Object.assign(this, value); } });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

  it('negotiates a viewer joining an already-running host and reports sanitized stages', async () => {
    const stream = { getVideoTracks: () => [{ readyState: 'live' }], getAudioTracks: () => [] } as unknown as MediaStream;
    let hostHealth: RelayHealth | undefined;
    let viewerHealth: RelayHealth | undefined;
    const host = await createHostChannelRelay('table', 'broadcast', 'session', stream, undefined, undefined, undefined,
      (health) => { hostHealth = health; });
    const viewer = await createViewerChannelRelay('table', vi.fn(), undefined, undefined, undefined, undefined,
      'session', undefined, undefined, undefined, (health) => { viewerHealth = health; });
    await vi.waitFor(() => expect(hostHealth?.answer).toBe('Received and applied'));
    expect(viewerHealth?.offer).toBe('Received');
    expect(viewerHealth?.answer).toBe('Sent');
    expect(hostHealth?.requests).toBe(1);
    expect(sent.map((item) => item.type)).toContain('host-offer');
    const offer = sent.find((item) => item.type === 'host-offer');
    for (const listener of listeners) listener({ payload: offer });
    await vi.waitFor(() => expect(sent.filter((item) => item.type === 'viewer-answer')).toHaveLength(2));
    expect(peers[0].setRemoteDescription).toHaveBeenCalledOnce();
    for (const listener of listeners) listener({ payload: { ...offer, payload: { type: 'offer', sdp: 'replacement-offer' } } });
    await vi.waitFor(() => expect(peers[0].setRemoteDescription).toHaveBeenCalledTimes(2));
    expect(JSON.stringify([hostHealth, viewerHealth])).not.toContain('private-offer');
    await viewer.stop();
    await host.stop();
  });

  it('does not let an old peer close a replacement or report a failed ICE send as successful', async () => {
    const stream = { getVideoTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;
    let health: RelayHealth | undefined;
    const host = await createHostChannelRelay('table', 'broadcast', 'session', stream, undefined, undefined, undefined,
      (value) => { health = value; });
    const ready = () => { for (const listener of listeners) listener({ payload: { type: 'viewer-ready', viewerId: 'v1' } }); };
    ready();
    await vi.waitFor(() => expect(sent.filter((item) => item.type === 'host-overlay-state')).toHaveLength(1));
    peers[0].connectionState = 'failed';
    peers[0].onconnectionstatechange?.();
    ready();
    await vi.waitFor(() => expect(sent.filter((item) => item.type === 'host-overlay-state')).toHaveLength(2));
    expect(peers).toHaveLength(2);
    peers[0].onconnectionstatechange?.();
    expect(peers[1].close).not.toHaveBeenCalled();
    channel.send.mockResolvedValueOnce('error' as never);
    peers[1].onicecandidate?.({ candidate: { toJSON: () => ({ candidate: 'private-address' }) } });
    await vi.waitFor(() => expect(health?.candidateSendFailures).toBe(1));
    expect(health?.candidatesSent).toBe(0);
    expect(JSON.stringify(health)).not.toContain('private-address');
    await host.stop();
  });

  it('queues viewer ICE candidates arriving while host authorization is pending', async () => {
    let authorize!: () => void;
    mocks.authorize.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(new Promise<void>((resolve) => { authorize = resolve; }));
    const stream = { getVideoTracks: () => [{ readyState: 'live' }], getAudioTracks: () => [] } as unknown as MediaStream;
    const host = await createHostChannelRelay('table', 'broadcast', 'session', stream);
    for (const listener of listeners) listener({ payload: { type: 'viewer-ready', viewerId: 'v1' } });
    for (const listener of listeners) listener({ payload: { type: 'viewer-ice', viewerId: 'v1', payload: { candidate: 'early' } } });
    authorize();
    await vi.waitFor(() => expect(sent.some((item) => item.type === 'host-offer')).toBe(true));
    for (const listener of listeners) listener({ payload: { type: 'viewer-answer', viewerId: 'v1', payload: { type: 'answer' } } });
    await vi.waitFor(() => expect(peers[0].addIceCandidate).toHaveBeenCalledOnce());
    await host.stop();
  });

  it('surfaces signaling sends rejected by the realtime channel', async () => {
    channel.send.mockResolvedValueOnce('error' as never);
    await expect(createViewerChannelRelay('table', vi.fn())).rejects.toThrow('not acknowledged');
  });

  it('cleans up abandoned viewer setup even when TURN acquisition is delayed', async () => {
    vi.useFakeTimers();
    let finishIce!: (value: { iceServers: RTCIceServer[]; source: string }) => void;
    mocks.ice.mockReturnValueOnce(new Promise((resolve) => { finishIce = resolve; }));
    const stream = { getVideoTracks: () => [], getAudioTracks: () => [] } as unknown as MediaStream;
    const host = await createHostChannelRelay('table', 'broadcast', 'session', stream);
    for (const listener of listeners) listener({ payload: { type: 'viewer-ready', viewerId: 'v1' } });
    await vi.advanceTimersByTimeAsync(60_000);
    finishIce({ iceServers: [], source: 'legacy-fallback' });
    await vi.advanceTimersByTimeAsync(0);
    expect(peers).toHaveLength(0);
    await host.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
