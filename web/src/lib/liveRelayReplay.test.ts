import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ channel: vi.fn(), ice: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ isSupabaseConfigured: true, supabase: { channel: mocks.channel } }));
vi.mock('@/lib/turnIce', () => ({ getTemporaryIceConfiguration: mocks.ice }));
vi.mock('@/lib/broadcastDirectory', () => ({
  getTdtvBroadcastByChannelId: vi.fn(),
  subscribeToTdtvBroadcastDirectory: vi.fn()
}));
import { createViewerChannelRelay } from './liveRelay';
import { initialStingerState, replayStingerReducer } from '@/components/ReplayStinger';

describe('viewer replay presentation signaling', () => {
  let receiver: (message: { payload: unknown }) => void;
  const channel = {
    subscribe: (callback: (status: string) => void) => callback('SUBSCRIBED'),
    on: (_type: string, _filter: unknown, callback: typeof receiver) => { receiver = callback; return channel; },
    send: vi.fn().mockResolvedValue('ok'),
    unsubscribe: vi.fn().mockResolvedValue('ok')
  };
  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('RTCPeerConnection', class { close = vi.fn(); });
    mocks.channel.mockReturnValue(channel);
    mocks.ice.mockResolvedValue({ iceServers: [] });
    channel.send.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('handles replay, targeted snapshots, return to live and host stop', async () => {
    const onPresentation = vi.fn();
    const onStream = vi.fn();
    const onHostStop = vi.fn();
    const relay = await createViewerChannelRelay('table', onStream, undefined, undefined, undefined, onPresentation, 'session', undefined, undefined, onHostStop);
    const viewerId = channel.send.mock.calls[0][0].payload.viewerId as string;
    const replay = { mode: 'REPLAY', speed: 0.5, metadata: null };
    receiver({ payload: { type: 'host-presentation-state', viewerId: 'another-viewer', payload: replay } });
    expect(onPresentation).not.toHaveBeenCalled();
    receiver({ payload: { type: 'host-presentation-state', viewerId, payload: replay } });
    receiver({ payload: { type: 'host-presentation-state', payload: { mode: 'LIVE', speed: 1, metadata: null } } });
    receiver({ payload: { type: 'host-presentation-state', payload: replay } });
    receiver({ payload: { type: 'host-presentation-state', payload: { mode: 'REPLAY', speed: 3, metadata: null } } });
    receiver({ payload: { type: 'host-stop' } });
    expect(onPresentation.mock.calls.map(([state]) => state.mode)).toEqual(['REPLAY', 'LIVE', 'REPLAY', 'LIVE']);
    expect(onStream).toHaveBeenCalledWith(null);
    expect(onHostStop).toHaveBeenCalledOnce();
    await relay.stop();
  });

  it('receives the authoritative intro snapshot, dismissal and replay state', async () => {
    const onPresentation = vi.fn();
    const relay = await createViewerChannelRelay('table', vi.fn(), undefined, undefined, undefined, onPresentation, 'session');
    const viewerId = channel.send.mock.calls[0][0].payload.viewerId as string;
    const intro = { startedAt: 1000, expiresAt: 11000, gameType: '9-Ball',
      players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 7 }, { name: 'Bob', comment: '', raceTo: 9 }] };
    const send = (payload: unknown, target?: string) => receiver({ payload: { type: 'host-presentation-state', viewerId: target, payload } });
    send({ mode: 'LIVE', speed: 1, metadata: null, intro }, 'other');
    expect(onPresentation).not.toHaveBeenCalled();
    send({ mode: 'LIVE', speed: 1, metadata: null, intro }, viewerId);
    send({ mode: 'REPLAY', speed: 1, metadata: null, intro });
    send({ mode: 'LIVE', speed: 1, metadata: null, intro: null });
    expect(onPresentation.mock.calls.map(([state]) => [state.mode, state.intro])).toEqual([
      ['LIVE', intro], ['REPLAY', intro], ['LIVE', null]
    ]);
    send({ mode: 'LIVE', speed: 1, metadata: null, intro: { ...intro, expiresAt: 999999 } });
    expect(onPresentation).toHaveBeenCalledTimes(3);
    await relay.stop();
  });

  it('accepts valid historical standalone scores and rejects malformed snapshots', async () => {
    const onPresentation = vi.fn();
    const relay = await createViewerChannelRelay('table', vi.fn(), undefined, undefined, undefined, onPresentation, 'session');
    const metadata = { tournamentId: 'event', tournamentName: 'Match', matchId: null, channelId: 'table',
      tableNumber: null, round: null, stage: null, raceTo: null, matchStatus: null,
      players: [{ id: 'a', name: 'Alice', score: 5 }, { id: 'b', name: 'Bob', score: 5 }],
      standalone: { revision: 3, gameType: '9-Ball', status: 'IN_PROGRESS', breaker: 0, winner: null,
        players: [{ name: 'Alice', raceTo: 7, score: 5 }, { name: 'Bob', raceTo: 9, score: 5 }] } };
    const send = (payload: unknown) => receiver({ payload: { type: 'host-presentation-state', payload } });
    send({ mode: 'REPLAY', speed: 1, metadata, standaloneMatch: true });
    send({ mode: 'REPLAY', speed: 1, metadata: { ...metadata, standalone: { ...metadata.standalone, breaker: 4 } } });
    expect(onPresentation).toHaveBeenCalledTimes(1);
    expect(onPresentation).toHaveBeenCalledWith(expect.objectContaining({ metadata, standaloneMatch: true }));
    await relay.stop();
  });

  it('starts the stinger only on relay switch messages, not presentation snapshots or heartbeats', async () => {
    let stinger = initialStingerState;
    const relay = await createViewerChannelRelay(
      'table',
      (stream) => { if (!stream) stinger = replayStingerReducer(stinger, { type: 'reset' }); },
      undefined, undefined, undefined, undefined, undefined,
      () => { stinger = replayStingerReducer(stinger, { type: 'start' }); }
    );
    const send = (mode: 'LIVE' | 'REPLAY') => receiver({
      payload: { type: 'host-presentation-state', payload: { mode, speed: 1, metadata: null } }
    });
    send('LIVE');
    expect(stinger.active).toBe(false);
    send('REPLAY');
    send('REPLAY');
    expect(stinger.active).toBe(false);
    receiver({ payload: { type: 'host-replay-transition' } });
    expect(stinger.active).toBe(true);
    expect(stinger.sequence).toBe(1);
    send('LIVE');
    receiver({ payload: { type: 'host-replay-transition' } });
    expect(stinger.sequence).toBe(2);
    receiver({ payload: { type: 'host-stop' } });
    expect(stinger.active).toBe(false);
    await relay.stop();
  });

  it('accepts only valid match overlays targeted to this viewer and clears them on stop', async () => {
    const onOverlay = vi.fn();
    const relay = await createViewerChannelRelay('table', vi.fn(), undefined, undefined, undefined, undefined, 'session', undefined, onOverlay);
    const viewerId = channel.send.mock.calls[0][0].payload.viewerId as string;
    const frame = {
      id: 'featured-match', kind: 'RACE', label: 'Featured Match', durationSeconds: 0,
      title: 'Round 1', subtitle: 'Current match-up', showScores: false, matchLabel: 'Round 1 • Match 1', raceTo: 2,
      players: [{ id: 'a', name: 'Alice', score: 0 }, { id: 'b', name: 'Bob', score: 0 }]
    };
    receiver({ payload: { type: 'host-overlay-state', viewerId: 'other', payload: frame } });
    receiver({ payload: { type: 'host-overlay-state', payload: { ...frame, players: [] } } });
    receiver({ payload: { type: 'host-overlay-state', payload: { ...frame, raceTo: -1 } } });
    expect(onOverlay).not.toHaveBeenCalled();
    receiver({ payload: { type: 'host-overlay-state', viewerId, payload: frame } });
    receiver({ payload: { type: 'host-stop' } });
    expect(onOverlay.mock.calls).toEqual([[frame], [null]]);
    await relay.stop();
  });
});
