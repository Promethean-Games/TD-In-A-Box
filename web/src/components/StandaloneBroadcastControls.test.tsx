// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredStandaloneMatch } from '@/lib/standaloneMatchApi';
import type { TdtvBroadcastDirectoryEntry } from '@/lib/broadcastDirectory';
import StandaloneBroadcastControls from './StandaloneBroadcastControls';

const mocks = vi.hoisted(() => ({
  session: { stream: null as MediaStream | null, relay: null as null | { channelId: string; broadcastId: string; relaySessionId: string; stop: ReturnType<typeof vi.fn>; updateStream: ReturnType<typeof vi.fn> } },
  publication: null as TdtvBroadcastDirectoryEntry | null,
  entitled: true, goLive: vi.fn(), refresh: vi.fn(), relay: vi.fn(), heartbeat: vi.fn(),
  publish: vi.fn(), clear: vi.fn(), presence: vi.fn(), stopPresence: vi.fn(), standby: vi.fn(), start: vi.fn(), media: vi.fn(), enumerate: vi.fn()
}));
vi.mock('@/lib/auth', () => ({ getCurrentUser: () => ({ id: 'director' }), canAccessEntitlement: () => mocks.entitled }));
vi.mock('@/lib/channel', () => ({
  getAllowedBroadcastChannelsForUser: () => [{ id: 'channel-1', number: 1234 }],
  formatChannelOptionLabel: () => 'Channel 1234'
}));
vi.mock('@/lib/broadcastHostSession', () => ({ broadcastHostSession: mocks.session }));
vi.mock('@/lib/broadcast', () => ({ publishBroadcastLiveStream: mocks.publish, clearPublishedBroadcastLiveStream: mocks.clear }));
vi.mock('@/lib/broadcastDirectory', () => ({
  refreshOwnedTdtvBroadcasts: mocks.refresh,
  getOwnedTdtvBroadcastByTournamentId: () => mocks.publication,
  setTdtvBroadcastHeartbeatChannel: mocks.heartbeat,
  setTdtvBroadcastStandby: mocks.standby,
  startTdtvBroadcast: mocks.start
}));
vi.mock('@/lib/liveRelay', () => ({ createHostChannelRelay: mocks.relay }));
vi.mock('@/lib/standaloneMatchApi', () => ({ goLiveStandaloneBroadcast: mocks.goLive }));
vi.mock('@/lib/tournamentCameraPresence', () => ({ updateTournamentCameraPresence: mocks.presence, stopTournamentCameraPresence: mocks.stopPresence }));
vi.mock('@/components/TdLogoManager', () => ({
  default: ({ tournamentId }: { tournamentId: string }) => <div>Logo settings for {tournamentId}</div>
}));

const match: StoredStandaloneMatch = {
  tournamentId: 'persisted-tournament', status: 'SCHEDULED', version: 1,
  details: {
    title: '', venue: 'Hall', city: '', state: '', scheduledStart: '2027-01-01T18:00:00Z',
    gameType: '9-Ball', payout: 'private payout', displayPayout: false, breakFormat: 'WINNER', openingBreaker: 0,
    players: [{ name: 'Alice', comment: '', raceTo: 5 }, { name: 'Bob', comment: '', raceTo: 7 }]
  },
  score: { scores: [0, 0], breaker: 0, breakerRevision: 0, winner: null, history: [] }
};
const publication: TdtvBroadcastDirectoryEntry = {
  tournamentId: match.tournamentId, broadcastId: 'broadcast-1', relaySessionId: 'session-1',
  channelId: 'channel-1', channelNumber: '1234', tournamentName: 'Alice vs. Bob', venueName: 'Hall',
  format: '9-Ball', scheduledStart: null, timeZone: 'UTC', status: 'LIVE', publicInfo: {},
  updatedAt: '2027-01-01', heartbeatAt: null, cameraAvailable: true
};
const videoTrack = { readyState: 'live', stop: vi.fn() };
const audioTrack = { enabled: true, stop: vi.fn() };
const stream = {
  getVideoTracks: () => [videoTrack], getAudioTracks: () => [audioTrack], getTracks: () => [videoTrack, audioTrack]
} as unknown as MediaStream;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.entitled = true;
  mocks.publication = null;
  mocks.session.stream = null;
  mocks.session.relay = null;
  mocks.refresh.mockResolvedValue([]);
  mocks.media.mockResolvedValue(stream);
  mocks.enumerate.mockResolvedValue([
    { kind: 'videoinput', deviceId: 'camera-1', label: 'Rear camera' },
    { kind: 'audioinput', deviceId: 'mic-1', label: 'Microphone 1' }
  ]);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: mocks.media, enumerateDevices: mocks.enumerate } });
  mocks.goLive.mockImplementation(async () => { mocks.publication = publication; return publication; });
  mocks.relay.mockImplementation(async () => ({
    channelId: publication.channelId, broadcastId: publication.broadcastId,
    relaySessionId: publication.relaySessionId, stop: vi.fn(), updateStream: vi.fn()
  }));
});
afterEach(cleanup);

function open() {
  return render(<StandaloneBroadcastControls match={match} publication={mocks.publication} preparing onPrepare={vi.fn()} onEnd={vi.fn()} />);
}
async function prepare(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Connect Camera and Microphone' }));
  await screen.findByText('Camera preview connected.');
  await user.click(screen.getByRole('checkbox'));
}

describe('standalone broadcast preparation', () => {
  it('uses the existing publication and relay with the persisted tournament and keeps the relay on scoring and winner changes', async () => {
    const user = userEvent.setup();
    const view = open();
    expect(screen.getByText('Logo settings for persisted-tournament')).toBeTruthy();
    await prepare(user);
    await user.selectOptions(screen.getByLabelText('Camera'), 'camera-1');
    await user.selectOptions(screen.getByLabelText('Microphone'), 'mic-1');
    await user.click(screen.getByRole('button', { name: 'Apply Camera and Microphone' }));
    expect(mocks.media).toHaveBeenLastCalledWith(expect.objectContaining({
      video: expect.objectContaining({ deviceId: { exact: 'camera-1' } }),
      audio: { deviceId: { exact: 'mic-1' } }
    }));
    await user.dblClick(screen.getByRole('button', { name: 'Go Live' }));
    await waitFor(() => expect(mocks.relay).toHaveBeenCalledTimes(1));
    expect(mocks.goLive).toHaveBeenCalledTimes(1);
    expect(mocks.goLive).toHaveBeenCalledWith(match, expect.objectContaining({ channelId: 'channel-1', channelNumber: '1234' }));
    expect(mocks.relay).toHaveBeenCalledWith('channel-1', 'broadcast-1', 'session-1', stream, expect.any(Function), expect.any(Function));
    expect(mocks.heartbeat).toHaveBeenCalledWith('channel-1', true, 'broadcast-1', 'session-1');
    expect(mocks.presence).toHaveBeenCalledWith('persisted-tournament', 'director', expect.any(Object));
    const host = mocks.session.relay;
    view.rerender(<StandaloneBroadcastControls match={{ ...match, version: 3, status: 'COMPLETED', score: { ...match.score, scores: [5, 2], winner: 0 } }}
      publication={publication} preparing onPrepare={vi.fn()} onEnd={vi.fn()} />);
    expect(mocks.relay).toHaveBeenCalledTimes(1);
    expect(host?.stop).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'End Broadcast' })).toBeTruthy();
  });

  it('reports denied permissions without publishing', async () => {
    mocks.media.mockRejectedValue(new Error('Permission denied'));
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole('button', { name: 'Connect Camera and Microphone' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Permission denied');
    expect(mocks.goLive).not.toHaveBeenCalled();
  });

  it('recovers an existing session without creating or replacing it', async () => {
    mocks.publication = publication;
    const user = userEvent.setup();
    open();
    await prepare(user);
    await user.click(screen.getByRole('button', { name: 'Go Live' }));
    await waitFor(() => expect(mocks.relay).toHaveBeenCalledTimes(1));
    expect(mocks.goLive).not.toHaveBeenCalled();
  });

  it('reports relay failures and returns the session to standby', async () => {
    mocks.relay.mockRejectedValue(new Error('Signaling unavailable'));
    const user = userEvent.setup();
    open();
    await prepare(user);
    await user.click(screen.getByRole('button', { name: 'Go Live' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Signaling unavailable');
    expect(mocks.standby).toHaveBeenCalledWith('channel-1', 'broadcast-1');
    expect(mocks.heartbeat).not.toHaveBeenCalledWith('channel-1', true, expect.anything(), expect.anything());
  });

  it('cleans up a relay that is terminated by moderation', async () => {
    const user = userEvent.setup();
    open();
    await prepare(user);
    await user.click(screen.getByRole('button', { name: 'Go Live' }));
    await waitFor(() => expect(mocks.session.relay).not.toBeNull());
    const onClosed = mocks.relay.mock.calls[0][5] as () => void;
    onClosed();
    expect(mocks.heartbeat).toHaveBeenCalledWith('channel-1', false);
    expect(mocks.clear).toHaveBeenCalledWith('channel-1');
    expect(mocks.stopPresence).toHaveBeenCalled();
    expect(mocks.session.stream).toBeNull();
    expect(mocks.session.relay).toBeNull();
  });

  it('blocks camera access and publication without entitlement', async () => {
    mocks.entitled = false;
    open();
    expect(screen.getByRole('button', { name: 'Connect Camera and Microphone' }).hasAttribute('disabled')).toBe(true);
    expect(mocks.goLive).not.toHaveBeenCalled();
  });
});
