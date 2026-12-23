import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PairSignalMessage } from './webrtcPairing';

const signaling = vi.hoisted(() => ({
  handler: null as ((message: PairSignalMessage) => void) | null,
  send: vi.fn(async (_message: PairSignalMessage) => {}),
  close: vi.fn()
}));
vi.mock('@/lib/webrtcPairing', () => ({
  createPairSignalClient: async (_code: string, handler: (message: PairSignalMessage) => void) => {
    signaling.handler = handler;
    return { send: signaling.send, close: signaling.close, transport: 'supabase' };
  },
  generatePairCode: () => 'ABC234',
  generatePairSessionId: () => 'host-id'
}));
vi.mock('@/lib/turnIce', () => ({ getTemporaryIceConfiguration: async () => ({ iceServers: [] }) }));

import { createRemotePhoneCameraSession, getRemotePhoneCameraSessions } from './remoteCameraPairing';

class FakePeer {
  static instances: FakePeer[] = [];
  connectionState: RTCPeerConnectionState = 'new';
  signalingState: RTCSignalingState = 'stable';
  remoteDescription: RTCSessionDescriptionInit | null = null;
  localDescription: { type: RTCSdpType; toJSON: () => RTCSessionDescriptionInit } | null = null;
  onconnectionstatechange: (() => void) | null = null;
  ontrack: ((event: { track: FakeTrack; streams: MediaStream[] }) => void) | null = null;
  closed = false;
  candidates: unknown[] = [];
  constructor() { FakePeer.instances.push(this); }
  addTransceiver() {}
  createDataChannel() { return Object.assign(new EventTarget(), { readyState: 'connecting', bufferedAmount: 0 }); }
  async createOffer() { return { type: 'offer' as const, sdp: 'offer' }; }
  async setLocalDescription() { this.localDescription = { type: 'offer', toJSON: () => ({ type: 'offer', sdp: 'offer' }) }; }
  async setRemoteDescription(description: RTCSessionDescriptionInit) { this.remoteDescription = description; }
  async addIceCandidate(candidate: unknown) { this.candidates.push(candidate); }
  close() { this.closed = true; }
}

class FakeTrack {
  kind = 'video';
  muted = false;
  readyState = 'live';
  onunmute: (() => void) | null = null;
  onended: (() => void) | null = null;
}

async function flush() {
  for (let i = 0; i < 15; i += 1) await Promise.resolve();
}

function message(type: PairSignalMessage['type'], sessionId: string, payload?: unknown) {
  signaling.handler?.({ type, from: 'sender', sessionId, ts: Date.now(), payload });
}

describe('phone camera reconnection', () => {
  afterEach(async () => {
    for (const session of getRemotePhoneCameraSessions()) await session.stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    signaling.handler = null;
    signaling.send.mockClear();
    signaling.close.mockClear();
    FakePeer.instances = [];
  });

  it('replaces a failed peer for a new sender session and ignores stale signals', async () => {
    vi.stubGlobal('RTCPeerConnection', FakePeer);
    vi.stubGlobal('RTCSessionDescription', class { constructor(value: object) { Object.assign(this, value); } });
    vi.stubGlobal('RTCIceCandidate', class { constructor(value: object) { Object.assign(this, value); } });
    const session = await createRemotePhoneCameraSession();
    const first = FakePeer.instances[0];
    message('ready', 'sender-1');
    await flush();
    message('answer', 'sender-1', { type: 'answer', sdp: 'first' });
    await flush();
    const track = new FakeTrack();
    const stream = { getVideoTracks: () => [track] } as unknown as MediaStream;
    first.connectionState = 'connected';
    first.ontrack?.({ track, streams: [stream] });
    first.onconnectionstatechange?.();
    expect(session.status).toBe('connected');
    message('ready', 'sender-1');
    await flush();
    expect(session.status).toBe('connected');

    message('ready', 'sender-2');
    message('ready', 'sender-2');
    await flush();
    expect(first.closed).toBe(true);
    expect(FakePeer.instances).toHaveLength(2);
    expect(session.stream).toBeNull();
    expect(session.status).toBe('connecting');
    const second = FakePeer.instances[1];
    message('ready', 'sender-1');
    message('answer', 'sender-1', { type: 'answer', sdp: 'stale' });
    message('ice', 'sender-1', { candidate: 'stale' });
    message('answer', 'sender-2', { type: 'answer', sdp: 'second' });
    await flush();
    expect(FakePeer.instances).toHaveLength(2);
    expect(second.remoteDescription?.sdp).toBe('second');
    expect(second.candidates).toHaveLength(0);
    track.onended?.();
    expect(session.status).toBe('connecting');
    const replacement = new FakeTrack();
    const nextStream = { getVideoTracks: () => [replacement] } as unknown as MediaStream;
    second.connectionState = 'connected';
    second.ontrack?.({ track: replacement, streams: [nextStream] });
    expect(session.stream).toBe(nextStream);
    expect(session.status).toBe('connected');
  });

  it('allows transient disconnections to recover and cancels recovery on stop', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('RTCPeerConnection', FakePeer);
    const session = await createRemotePhoneCameraSession();
    const peer = FakePeer.instances[0];
    const track = new FakeTrack();
    const stream = { getVideoTracks: () => [track] } as unknown as MediaStream;
    peer.connectionState = 'connected';
    peer.ontrack?.({ track, streams: [stream] });
    peer.connectionState = 'disconnected';
    peer.onconnectionstatechange?.();
    await vi.advanceTimersByTimeAsync(4_000);
    peer.connectionState = 'connected';
    peer.onconnectionstatechange?.();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(session.status).toBe('connected');
    expect(session.stream).toBe(stream);
    peer.connectionState = 'disconnected';
    peer.onconnectionstatechange?.();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(session.status).toBe('connecting');
    expect(session.stream).toBeNull();
    await session.stop();
    message('ready', 'new-sender');
    await flush();
    expect(FakePeer.instances).toHaveLength(1);
    expect(getRemotePhoneCameraSessions()).toHaveLength(0);
  });
});
