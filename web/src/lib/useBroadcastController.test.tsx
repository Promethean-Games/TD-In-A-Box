// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TdtvBroadcastDirectoryEntry, TdtvBroadcastPublishInput } from './broadcastDirectory';
import type { StoredStandaloneMatch } from './standaloneMatchApi';
import { useBroadcastController, type BroadcastStart } from './useBroadcastController';

const mocks = vi.hoisted(() => ({
  standard: vi.fn(), standalone: vi.fn(), refresh: vi.fn(), current: vi.fn(), start: vi.fn(),
  end: vi.fn(), cancel: vi.fn(), standby: vi.fn(), heartbeat: vi.fn(), publish: vi.fn(),
  clear: vi.fn(), stopPresence: vi.fn(), relay: vi.fn(), reconcile: vi.fn(), resolve: vi.fn(),
  host: { relay: null, stream: null }
}));
vi.mock('./broadcastDirectory', () => ({
  goLiveTdtvBroadcast: mocks.standard, refreshOwnedTdtvBroadcasts: mocks.refresh,
  getOwnedTdtvBroadcastByTournamentId: mocks.current, startTdtvBroadcast: mocks.start,
  endTdtvBroadcast: mocks.end, cancelTdtvBroadcast: mocks.cancel,
  setTdtvBroadcastStandby: mocks.standby, setTdtvBroadcastHeartbeatChannel: mocks.heartbeat,
  reconcileBroadcastHeartbeat: mocks.reconcile, resolveTdtvChannel: mocks.resolve
}));
vi.mock('./standaloneMatchApi', () => ({ goLiveStandaloneBroadcast: mocks.standalone }));
vi.mock('./broadcast', () => ({ clearPublishedBroadcastLiveStream: mocks.clear, publishBroadcastLiveStream: mocks.publish }));
vi.mock('./broadcastHostSession', () => ({ broadcastHostSession: mocks.host }));
vi.mock('./tournamentCameraPresence', () => ({ stopTournamentCameraPresence: mocks.stopPresence }));
vi.mock('./liveRelay', () => ({ createHostChannelRelay: mocks.relay }));

const publication: TdtvBroadcastDirectoryEntry = {
  broadcastId: 'broadcast', relaySessionId: 'relay', tournamentId: 'event', channelId: 'channel',
  channelNumber: '1', tournamentName: 'Event', venueName: 'Hall', format: '9-Ball',
  scheduledStart: null, timeZone: 'UTC', status: 'LIVE', publicInfo: {}, updatedAt: '2027-01-01',
  heartbeatAt: null, cameraAvailable: true
};
const input: TdtvBroadcastPublishInput = {
  tournamentId: 'event', channelId: 'channel', channelNumber: '1', tournamentName: 'Event',
  venueName: 'Hall', format: '9-Ball', scheduledStart: null, timeZone: 'UTC', status: 'LIVE', publicInfo: {}
};
const match = { tournamentId: 'event' } as StoredStandaloneMatch;
const events: BroadcastStart[] = [
  { eventType: 'STANDARD', input },
  { eventType: 'STANDALONE_MATCH', match, target: { channelId: 'channel', channelNumber: '1', timeZone: 'UTC' } }
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.current.mockReturnValue(null);
  mocks.refresh.mockResolvedValue([]);
  mocks.standard.mockResolvedValue(publication);
  mocks.standalone.mockResolvedValue(publication);
  mocks.resolve.mockResolvedValue({ channelId: 'channel', channelNumber: '1', channelType: 'TD', ownerId: 'owner' });
  mocks.end.mockResolvedValue({ ...publication, status: 'ENDED' });
  mocks.host.relay = null;
  mocks.host.stream = null;
});
afterEach(cleanup);

describe.each(events)('$eventType shared publication lifecycle', (event) => {
  it('starts, activates and ends through shared lifecycle functions', async () => {
    const { result } = renderHook(() => useBroadcastController());
    const started = await result.current.prepareLive(event);
    expect(started.publication).toEqual(publication);
    expect(mocks.heartbeat).toHaveBeenCalledWith('channel', true, 'broadcast', 'relay');
    const stream = {} as MediaStream;
    act(() => result.current.activate(publication, stream));
    expect(mocks.heartbeat).toHaveBeenCalledWith('channel', true, 'broadcast', 'relay');
    expect(mocks.publish).toHaveBeenCalledWith('channel', stream);
    await result.current.terminate(publication, { cancelScheduled: false, releaseMedia: true });
    expect(mocks.end).toHaveBeenCalledWith('channel', 'broadcast');
    expect(mocks.heartbeat).toHaveBeenCalledWith('channel', false, 'broadcast', 'relay');
    expect(mocks.clear).toHaveBeenCalledWith('channel');
  });

  it('reconciles heartbeats when host signaling subscribes or reconnects', async () => {
    const relay = { stop: vi.fn().mockResolvedValue(undefined) };
    mocks.relay.mockImplementation(async (_channel, _broadcast, _session, _stream, _error, _closed, subscribed) => {
      subscribed();
      return relay;
    });
    const { result } = renderHook(() => useBroadcastController());
    await result.current.openRelay(publication, {} as MediaStream, vi.fn());
    expect(mocks.reconcile).toHaveBeenCalledWith('channel', 'broadcast');
  });

  it('rejects concurrent start attempts and propagates publication failures', async () => {
    let reject!: (error: Error) => void;
    const pending = new Promise((_resolve, rejectPromise) => { reject = rejectPromise; });
    if (event.eventType === 'STANDARD') mocks.standard.mockReturnValueOnce(pending);
    else mocks.standalone.mockReturnValueOnce(pending);
    const { result } = renderHook(() => useBroadcastController());
    const first = result.current.prepareLive(event);
    await expect(result.current.prepareLive(event)).rejects.toThrow('already starting');
    reject(new Error('Publication failed'));
    await expect(first).rejects.toThrow('Publication failed');
    expect(mocks.heartbeat).not.toHaveBeenCalled();
  });
});

it('reuses an existing standalone publication without a new go-live request', async () => {
  mocks.current.mockReturnValue(publication);
  const { result } = renderHook(() => useBroadcastController());
  const started = await result.current.prepareLive(events[1]);
  expect(started.activated).toBe(false);
  expect(mocks.standalone).not.toHaveBeenCalled();
});

it('reuses the authoritative standalone assignment even when the browser selection is stale', async () => {
  mocks.current.mockReturnValue(publication);
  const { result } = renderHook(() => useBroadcastController());
  const started = await result.current.prepareLive({
    eventType: 'STANDALONE_MATCH', match,
    target: { channelId: 'stale-browser-channel', channelNumber: '9999', timeZone: 'UTC' }
  });
  expect(started.publication.channelId).toBe('channel');
  expect(mocks.resolve).toHaveBeenCalledWith('event', 'stale-browser-channel');
});

it('does not resume a standalone session if its assignment changed during recovery', async () => {
  mocks.current.mockReturnValue({ ...publication, status: 'INTERRUPTED' });
  mocks.resolve.mockResolvedValue({ channelId: 'other', channelNumber: '2', channelType: 'TD', ownerId: 'owner' });
  const { result } = renderHook(() => useBroadcastController());
  await expect(result.current.prepareLive(events[1])).rejects.toThrow('assignment changed');
  expect(mocks.start).not.toHaveBeenCalled();
  expect(mocks.heartbeat).not.toHaveBeenCalled();
});

it('closes a relay that finishes connecting after its controller unmounts', async () => {
  let resolve!: (value: object) => void;
  mocks.relay.mockReturnValue(new Promise((complete) => { resolve = complete; }));
  const { result, unmount } = renderHook(() => useBroadcastController());
  const pending = result.current.openRelay(publication, {} as MediaStream, vi.fn());
  unmount();
  const relay = { stop: vi.fn().mockResolvedValue(undefined) };
  resolve(relay);
  await expect(pending).rejects.toThrow('preparation closed');
  expect(relay.stop).toHaveBeenCalledOnce();
  expect(mocks.host.relay).toBeNull();
});
