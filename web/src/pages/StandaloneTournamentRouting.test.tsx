// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Link, MemoryRouter, Route, RouterProvider, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Dashboard from './Dashboard';
import StandaloneMatchSetup from './StandaloneMatchSetup';
import Tournament from './Tournament';
import { db } from '@/lib/tournament';
import { loadStandaloneTournament } from '@/lib/loadStandaloneTournament';
import { useTournamentStore } from '@/store/tournamentStore';
import { changeStandaloneScore, confirmStandaloneWinner, overrideStandaloneBreaker, undoStandaloneScore } from '@/lib/standaloneMatch';
import type { StandaloneMatchCommand, StoredStandaloneMatch } from '@/lib/standaloneMatchApi';
import { broadcastHostSession } from '@/lib/broadcastHostSession';
import { prepareStandaloneTournament } from '@/lib/standaloneTournament';
import type { TdtvBroadcastDirectoryEntry } from '@/lib/broadcastDirectory';

const server = vi.hoisted(() => ({
  configured: false,
  row: null as null | { id: string; event_type: string; sync_revision: number; sync_snapshot: unknown; sync_deleted_at: null },
  match: null as null | StoredStandaloneMatch,
  rpc: vi.fn(),
  from: vi.fn(),
  getSession: vi.fn(),
  publication: null as TdtvBroadcastDirectoryEntry | null,
  listeners: new Set<() => void>(),
  goLive: vi.fn(),
  end: vi.fn(),
  relayStop: vi.fn(),
  openRelay: vi.fn(),
  replayEnabled: false,
  replayStreams: [] as MediaStream[],
  phoneSessions: [] as import('@/lib/remoteCameraPairing').RemotePhoneCameraSession[]
}));
vi.mock('@/lib/supabase', () => ({
  get isSupabaseConfigured() { return server.configured; },
  supabase: { rpc: server.rpc, from: server.from, auth: { getSession: server.getSession } }
}));
vi.mock('@/lib/broadcastDirectory', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/broadcastDirectory')>();
  return {
    ...actual,
    subscribeToTdtvBroadcastDirectory: (listener: () => void) => {
      server.listeners.add(listener);
      return () => server.listeners.delete(listener);
    },
    getOwnedTdtvBroadcastByTournamentId: (id: string) => server.publication?.tournamentId === id ? server.publication : null,
    refreshOwnedTdtvBroadcasts: async () => server.publication ? [server.publication] : [],
    goLiveTdtvBroadcast: (...args: unknown[]) => server.goLive(...args),
    endTdtvBroadcast: (...args: unknown[]) => server.end(...args),
    setTdtvBroadcastHeartbeatChannel: vi.fn()
  };
});
vi.mock('@/lib/liveRelay', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/liveRelay')>(),
  createHostChannelRelay: (...args: unknown[]) => server.openRelay(...args)
}));
vi.mock('@/lib/remoteCameraPairing', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/remoteCameraPairing')>(),
  getRemotePhoneCameraSessions: () => server.phoneSessions,
  subscribeToRemotePhoneCameraSessions: () => () => {}
}));
vi.mock('@/lib/platformBroadcastOverlays', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/platformBroadcastOverlays')>(),
  listPlatformBroadcastOverlays: async () => [],
  subscribeToPlatformBroadcastOverlays: () => () => {}
}));
vi.mock('@/lib/instantReplay', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/instantReplay')>(),
  isReplayCaptureSupported: () => server.replayEnabled,
  RollingReplayRecorder: class {
    constructor(_metadata: unknown, private progress: (value: number) => void) {}
    async start(stream: MediaStream) { server.replayStreams.push(stream); this.progress(30_000); return true; }
    stop() {}
    async capture() {
      return { id: 'clip', blob: new Blob(['clip']), mimeType: 'video/webm', capturedAt: '2027-01-01T00:00:00Z',
        durationMs: 30000, selectedStartMs: 0, selectedEndMs: 30000, initialMetadata: null, snapshots: [] };
    }
  }
}));

function Location() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}{location.search}</div>;
}

beforeEach(() => {
  server.configured = false;
  vi.stubGlobal('Request', class {
    url: string;
    signal?: AbortSignal;
    method = 'GET';
    constructor(url: string, init?: RequestInit) { this.url = url; this.signal = init?.signal ?? undefined; }
  });
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  localStorage.clear();
  localStorage.setItem('tdiab_current_user', JSON.stringify({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Director', email: 'director@example.test',
    role: 'TD', tier: 'PRO_PLUS', status: 'ACTIVE', verified: true, venueIds: []
  }));
  db.refreshFromStorage();
  useTournamentStore.setState({ tournaments: [], currentTournament: null, error: null, loading: false });
  server.row = null;
  server.match = null;
  server.publication = null;
  server.phoneSessions = [];
  server.replayEnabled = false;
  server.replayStreams = [];
  server.listeners.clear();
  broadcastHostSession.stream = null;
  broadcastHostSession.relay = null;
  broadcastHostSession.introducedRelaySessionId = undefined;
  server.getSession.mockResolvedValue({ data: { session: { user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } } }, error: null });
  server.from.mockImplementation(() => {
    const query = {
      select: () => query, eq: () => query,
      maybeSingle: async () => ({ data: server.row, error: null })
    };
    return query;
  });
  server.rpc.mockImplementation(async (name: string, args: Record<string, unknown> = {}) => {
    if (name === 'save_director_tournament') {
      const { standaloneDetails, ...snapshot } = structuredClone(args.p_snapshot) as
        import('@/lib/tournament').Tournament & { standaloneDetails: object };
      snapshot.matches[0].state = 'READY';
      server.row = { id: String(args.p_id), event_type: 'STANDALONE_MATCH', sync_revision: 1, sync_snapshot: snapshot, sync_deleted_at: null };
      server.match = {
        tournamentId: String(args.p_id), details: standaloneDetails as StoredStandaloneMatch['details'], status: 'SCHEDULED', version: 1,
        score: { scores: [0, 0], breaker: 0, breakerRevision: 0, winner: null, history: [] }
      };
      return { data: { status: 'saved', revision: 1, snapshot }, error: null };
    }
    if (name === 'get_my_open_standalone_matches') return { data: server.match ? [server.match] : [], error: null };
    if (name === 'report_tournament_camera_presence') return { data: null, error: null };
    if (name === 'get_standalone_match') return { data: structuredClone(server.match), error: null };
    if (name === 'mutate_standalone_match' && server.match) {
      const current = server.match;
      const command = args.p_command as StandaloneMatchCommand;
      let score = current.score;
      if (command.action === 'SCORE') score = changeStandaloneScore(current.details, score, command.player, command.delta);
      if (command.action === 'UNDO') score = undoStandaloneScore(score);
      if (command.action === 'BREAKER') score = overrideStandaloneBreaker(score, command.player);
      if (command.action === 'CONFIRM_WINNER') score = confirmStandaloneWinner(current.details, score);
      server.match = { ...current, score, version: current.version + 1,
        status: command.action === 'CONFIRM_WINNER' ? 'COMPLETED' : command.action === 'SCORE' ? 'IN_PROGRESS' : current.status };
      return { data: structuredClone(server.match), error: null };
    }
    return { data: null, error: { message: `Unexpected RPC ${name}` } };
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); Reflect.deleteProperty(navigator, 'mediaDevices'); });

describe('standalone tournament routing', () => {
  it('confirms saved share overrides and clears the notice when the draft changes', async () => {
    let tournament = db.create('Payout confirmation', 'SINGLE_ELIMINATION');
    tournament = db.update({ ...tournament, players: [
      { id: 'one', displayName: 'One', entryOrder: 1, seed: 1, status: 'REGISTERED',
        wins: 0, losses: 0, eliminated: false, identityMode: 'UNRESOLVED', universalProfileId: null },
      { id: 'two', displayName: 'Two', entryOrder: 2, seed: 2, status: 'REGISTERED',
        wins: 0, losses: 0, eliminated: false, identityMode: 'UNRESOLVED', universalProfileId: null }
    ] });
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={[`/tournament/${tournament.id}`]}>
      <Routes><Route path="/tournament/:id" element={<Tournament />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('Payout confirmation');
    await user.click(screen.getByRole('button', { name: /Payouts/ }));
    await user.click(screen.getByRole('button', { name: /Payout Structure Override/ }));
    await user.click(screen.getByRole('button', { name: 'Apply Share Overrides' }));
    expect(await screen.findByText('Share overrides saved on this device.')).toHaveProperty('role', 'status');
    fireEvent.change(screen.getByLabelText('Payout share for place 1'), { target: { value: '70' } });
    expect(screen.queryByText('Share overrides saved on this device.')).toBeNull();
  });

  it('offers authenticated assignments when resolution is ambiguous and refreshes on reconnect', async () => {
    server.configured = true;
    const tournament = db.create('Online event', 'SINGLE_ELIMINATION');
    localStorage.setItem('tdiab_channel_registry', JSON.stringify([{
      id: 'stale-local', number: 1000, type: 'TD', status: 'ACTIVE', entityType: 'TD',
      entityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', entityName: 'Local', createdAt: '2027-01-01'
    }]));
    const baseRpc = server.rpc.getMockImplementation()!;
    let serverNumber = '0017';
    server.rpc.mockImplementation(async (name: string, args: Record<string, unknown> = {}) => {
      if (name === 'resolve_tdtv_channel') {
        return args.p_channel_id === 'known-id'
          ? { data: { channel_id: 'known-id', channel_number: serverNumber, channel_type: 'LEGACY', owner_id: 'owner' }, error: null }
          : { data: null, error: { message: 'ambiguous ownership' } };
      }
      if (name === 'list_my_tdtv_channels') return { data: [
        { channel_id: 'known-id', channel_number: '0017', channel_type: 'LEGACY', owner_id: 'owner' },
        { channel_id: 'other-id', channel_number: '1002', channel_type: 'TD', owner_id: 'owner' }
      ], error: null };
      if (name === 'get_my_event_schedule') return { data: null, error: null };
      return baseRpc(name, args);
    });
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={[`/tournament/${tournament.id}`]}>
      <Routes><Route path="/tournament/:id" element={<Tournament />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('Online event');
    await user.click(screen.getByRole('button', { name: /Broadcast/ }));
    await user.click(screen.getByText('Advanced broadcast settings'));
    expect(await screen.findByText(/ambiguous ownership/)).toBeTruthy();
    expect(server.rpc).toHaveBeenCalledWith('resolve_tdtv_channel', {
      p_channel_id: null, p_channel_number: null, p_tournament_id: tournament.id
    });
    await user.selectOptions(await screen.findByRole('combobox', { name: /Choose an assigned channel/ }), 'known-id');
    expect(await screen.findByText(/This tournament uses channel 0017/)).toBeTruthy();
    expect(server.rpc).toHaveBeenCalledWith('resolve_tdtv_channel', {
      p_channel_id: 'known-id', p_channel_number: null, p_tournament_id: tournament.id
    });
    expect(screen.queryByRole('option', { name: /Local/ })).toBeNull();
    serverNumber = '0018';
    fireEvent(window, new Event('online'));
    expect(await screen.findByText(/This tournament uses channel 0018/)).toBeTruthy();
  });

  it('offers multiple channels after automatic resolution and respects the tournament assignment', async () => {
    server.configured = true;
    const tournament = db.create('Assigned event', 'SINGLE_ELIMINATION');
    const baseRpc = server.rpc.getMockImplementation()!;
    server.rpc.mockImplementation(async (name: string, args: Record<string, unknown> = {}) => {
      if (name === 'resolve_tdtv_channel') return {
        data: { channel_id: 'assigned', channel_number: '0017', channel_type: 'LEGACY', owner_id: 'owner' }, error: null
      };
      if (name === 'list_my_tdtv_channels') return { data: [
        { channel_id: 'assigned', channel_number: '0017', channel_type: 'LEGACY', owner_id: 'owner' },
        { channel_id: 'other', channel_number: '1002', channel_type: 'TD', owner_id: 'owner' }
      ], error: null };
      if (name === 'get_my_event_schedule') return { data: null, error: null };
      return baseRpc(name, args);
    });
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={[`/tournament/${tournament.id}`]}>
      <Routes><Route path="/tournament/:id" element={<Tournament />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('Assigned event');
    await user.click(screen.getByRole('button', { name: /Broadcast/ }));
    await user.click(screen.getByText('Advanced broadcast settings'));
    const picker = await screen.findByRole('combobox', { name: /Choose an assigned channel/ });
    await user.selectOptions(picker, 'other');
    await waitFor(() => expect(server.rpc).toHaveBeenCalledWith('resolve_tdtv_channel', {
      p_channel_id: 'other', p_channel_number: null, p_tournament_id: tournament.id
    }));
    expect(await screen.findByText(/This tournament uses channel 0017/)).toBeTruthy();
    await waitFor(() => expect((picker as HTMLSelectElement).value).toBe('assigned'));
  });

  it('surfaces list failures and retries without falling back to browser channels', async () => {
    server.configured = true;
    const tournament = db.create('Retry event', 'SINGLE_ELIMINATION');
    const baseRpc = server.rpc.getMockImplementation()!;
    let unavailable = true;
    server.rpc.mockImplementation(async (name: string, args: Record<string, unknown> = {}) => {
      if (name === 'resolve_tdtv_channel') return { data: null, error: { message: 'ambiguous ownership' } };
      if (name === 'list_my_tdtv_channels') return unavailable
        ? { data: null, error: { message: 'offline' } }
        : { data: [{ channel_id: 'known', channel_number: '1001', channel_type: 'TD', owner_id: 'owner' }], error: null };
      if (name === 'get_my_event_schedule') return { data: null, error: null };
      return baseRpc(name, args);
    });
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={[`/tournament/${tournament.id}`]}>
      <Routes><Route path="/tournament/:id" element={<Tournament />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('Retry event');
    await user.click(screen.getByRole('button', { name: /Broadcast/ }));
    await user.click(screen.getByText('Advanced broadcast settings'));
    expect(await screen.findByText(/Unable to load your TDTV channels: offline/)).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: /Choose an assigned channel/ })).toBeNull();
    unavailable = false;
    await user.click(screen.getByRole('button', { name: 'Retry channel list' }));
    expect(await screen.findByRole('option', { name: /Channel 1001/ })).toBeTruthy();
  });

  it.each(['STANDARD', 'STANDALONE_MATCH'] as const)('sends microphone audio over the existing relay for %s and restores it after replay', async (eventType) => {
    const details: StoredStandaloneMatch['details'] = {
      title: 'Cash match', venue: 'Hall', city: '', state: '', scheduledStart: '2027-01-01T12:00:00Z',
      gameType: '9-Ball', payout: '', displayPayout: false,
      players: [{ name: 'Alice', comment: '', raceTo: 2 }, { name: 'Bob', comment: '', raceTo: 3 }],
      breakFormat: 'WINNER', openingBreaker: 0
    };
    const id = eventType === 'STANDARD' ? db.create('Standard event', 'SINGLE_ELIMINATION').id : 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    if (eventType === 'STANDALONE_MATCH') {
      const snapshot = prepareStandaloneTournament(id, details);
      snapshot.matches[0].state = 'READY';
      server.row = { id, event_type: eventType, sync_revision: 1, sync_snapshot: snapshot, sync_deleted_at: null };
      server.match = { tournamentId: id, details, status: 'SCHEDULED', version: 1,
        score: { scores: [0, 0], breaker: 0, breakerRevision: 0, winner: null, history: [] } };
    }
    localStorage.setItem('tdiab_channel_registry', JSON.stringify([{
      id: 'channel-1', number: 1001, type: 'TD', status: 'ACTIVE', entityType: 'TD',
      entityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', entityName: 'Director channel', tier: 'PRO_PLUS', createdAt: '2027-01-01'
    }]));
    localStorage.setItem('tdiab_broadcast_runtime_config', JSON.stringify({
      channelId: 'channel-1', cameraId: 'remote-phone-1', connectedCameraIds: ['remote-phone-1'],
      cameraTableMap: { 'remote-phone-1': 1 }, streamStatus: 'STANDBY'
    }));
    class TestStream {
      constructor(private tracks: MediaStreamTrack[] = []) {}
      getTracks() { return this.tracks; }
      getVideoTracks() { return this.tracks.filter((track) => track.kind === 'video'); }
      getAudioTracks() { return this.tracks.filter((track) => track.kind === 'audio'); }
    }
    vi.stubGlobal('MediaStream', TestStream);
    const makeTrack = (kind: string, id: string) => ({ kind, id, enabled: true, readyState: 'live', stop: vi.fn(), onended: null });
    const video = makeTrack('video', 'camera');
    const cameraAudio = makeTrack('audio', 'camera-audio');
    const mic1 = makeTrack('audio', 'mic-1');
    const mic2 = makeTrack('audio', 'mic-2');
    const retryMic2 = makeTrack('audio', 'mic-2-retry');
    const mic3 = makeTrack('audio', 'mic-3');
    const mic4 = makeTrack('audio', 'mic-4');
    const replayVideo = makeTrack('video', 'replay-video');
    const replayAudio = makeTrack('audio', 'replay-audio');
    const asTrack = (track: ReturnType<typeof makeTrack>) => track as unknown as MediaStreamTrack;
    const camera = new TestStream([asTrack(video), asTrack(cameraAudio)]) as unknown as MediaStream;
    const replay = new TestStream([asTrack(replayVideo), asTrack(replayAudio)]) as unknown as MediaStream;
    const getUserMedia = vi.fn().mockResolvedValueOnce(new TestStream([asTrack(mic1)]))
      .mockResolvedValueOnce(new TestStream([asTrack(mic2)]))
      .mockResolvedValueOnce(new TestStream([asTrack(retryMic2)]))
      .mockResolvedValueOnce(new TestStream([asTrack(mic3)]))
      .mockResolvedValueOnce(new TestStream([asTrack(mic4)]));
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia,
      enumerateDevices: vi.fn().mockResolvedValue([
        { kind: 'audioinput', deviceId: 'mic-1', label: 'USB mic' },
        { kind: 'audioinput', deviceId: 'mic-2', label: 'Second mic' }
      ])
    } });
    vi.stubGlobal('AudioContext', class {
      state = 'running';
      createMediaStreamSource() { return { connect: vi.fn(), disconnect: vi.fn() }; }
      createAnalyser() { return { fftSize: 256, disconnect: vi.fn(), getByteTimeDomainData: (array: Uint8Array) => array.fill(128) }; }
      close() { return Promise.resolve(); }
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = vi.fn().mockReturnValue('blob:replay');
      static revokeObjectURL = vi.fn();
    });
    broadcastHostSession.stream = camera;
    server.phoneSessions = [{ cameraId: 'remote-phone-1', stream: camera, status: 'connected',
      setPreviewState: vi.fn() } as unknown as import('@/lib/remoteCameraPairing').RemotePhoneCameraSession];
    server.replayEnabled = true;
    const updateStream = vi.fn().mockResolvedValue(undefined);
    const updatePresentation = vi.fn().mockResolvedValue(undefined);
    server.openRelay.mockImplementation(async (channelId: string, broadcastId: string, relaySessionId: string) => ({
      channelId, broadcastId, relaySessionId, stop: server.relayStop, updateStream, subscribeHealth: () => () => undefined,
      updateOverlay: vi.fn().mockResolvedValue(undefined), updatePresentation
    }));
    server.goLive.mockImplementation(async () => {
      server.publication = { tournamentId: id, broadcastId: 'broadcast', relaySessionId: 'relay', channelId: 'channel-1',
        channelNumber: '1001', tournamentName: 'Match', venueName: 'Hall', format: '9-Ball',
        scheduledStart: null, timeZone: 'UTC', status: 'LIVE', publicInfo: {}, updatedAt: '2027-01-01',
        heartbeatAt: null, cameraAvailable: true };
      server.listeners.forEach((listener) => listener());
      return server.publication;
    });
    const user = userEvent.setup();
    const router = createMemoryRouter([
      { path: '/', element: <div>Dashboard destination</div> },
      { path: '/tournament/:id', element: <><Link to="/">Dashboard link</Link><Tournament /></> }
    ], { initialEntries: ['/', `/tournament/${id}${eventType === 'STANDALONE_MATCH' ? '?standalone=1' : ''}`], initialIndex: 1 });
    render(<RouterProvider router={router} />);
    if (eventType === 'STANDARD') {
      await screen.findByText('Standard event');
      await user.click(screen.getByRole('button', { name: /Broadcast/ }));
    }
    await screen.findByRole('heading', { name: 'Camera Hub' });
    expect(screen.queryByAltText('Promethean Games')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Broadcast Hub' })).toBeNull();
    expect(screen.getByText('Advanced broadcast settings').closest('details')?.open).toBe(false);
    if (eventType === 'STANDALONE_MATCH') {
      expect(await screen.findByRole('region', { name: 'Match scoreboard' })).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Show Player Intro' }));
      expect(await screen.findByRole('region', { name: 'Player introduction' })).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'Match scoreboard' })).toBeNull();
      expect(server.openRelay).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Hide Player Intro' }));
      expect(screen.getByRole('region', { name: 'Match scoreboard' })).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'Player introduction' })).toBeNull();
    } else {
      expect(screen.queryByRole('button', { name: 'Show Player Intro' })).toBeNull();
    }
    await screen.findByRole('option', { name: 'USB mic' });
    expect((screen.getByLabelText('Audio Input') as HTMLSelectElement).value).toBe('camera-audio');
    await user.selectOptions(screen.getByLabelText('Audio Input'), 'mic-1');
    await screen.findByText('Microphone Active');
    if (eventType === 'STANDARD') {
      await user.click(screen.getByRole('button', { name: /Roster/ }));
      expect(mic1.stop).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: /Broadcast/ }));
      expect((screen.getByLabelText('Audio Input') as HTMLSelectElement).value).toBe('mic-1');
    }
    await user.click(screen.getByRole('button', { name: 'Mute microphone' }));
    expect(mic1.enabled).toBe(false);
    const go = screen.getByRole('button', { name: 'Go live to TDTV channel' });
    await waitFor(() => expect(go.hasAttribute('disabled')).toBe(false));
    await user.click(go);
    await user.click(screen.getByRole('checkbox', { name: /I agree this stream/ }));
    await user.click(screen.getByRole('button', { name: 'Confirm and go live' }));
    await waitFor(() => expect(server.openRelay).toHaveBeenCalledTimes(1));
    if (eventType === 'STANDALONE_MATCH') {
      await waitFor(() => expect(updatePresentation).toHaveBeenCalledWith(expect.objectContaining({
        intro: expect.objectContaining({ gameType: '9-Ball', players: details.players })
      })));
      const before = updateStream.mock.calls.length;
      await user.click(screen.getByRole('button', { name: 'Hide Player Intro' }));
      await waitFor(() => expect(updatePresentation).toHaveBeenLastCalledWith(expect.objectContaining({ intro: null })));
      await user.click(screen.getByRole('button', { name: 'Show Player Intro' }));
      await waitFor(() => expect(updatePresentation).toHaveBeenLastCalledWith(expect.objectContaining({ intro: expect.any(Object) })));
      expect(updateStream).toHaveBeenCalledTimes(before);
      expect(server.openRelay).toHaveBeenCalledTimes(1);
    }
    const initial = server.openRelay.mock.calls[0][3] as MediaStream;
    expect(initial.getVideoTracks()).toEqual([video]);
    expect(initial.getAudioTracks()).toEqual([mic1]);
    await waitFor(() => expect(server.replayStreams.at(-1)?.getAudioTracks()).toEqual([]));
    await user.click(screen.getByRole('button', { name: 'Unmute microphone' }));
    expect(mic1.enabled).toBe(true);
    await waitFor(() => expect(server.replayStreams.at(-1)?.getAudioTracks()).toEqual([mic1]));
    await waitFor(() => expect(updateStream).toHaveBeenCalled());
    updateStream.mockRejectedValueOnce(new Error('Sender rejected microphone'));
    await user.selectOptions(screen.getByLabelText('Audio Input'), 'mic-2');
    expect((await within(screen.getByRole('region', { name: 'Microphone setup' })).findByRole('alert')).textContent).toContain('Sender rejected microphone');
    expect(mic2.stop).toHaveBeenCalledTimes(1);
    expect(mic1.stop).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Audio Input') as HTMLSelectElement).value).toBe('mic-1');
    await user.click(screen.getByRole('button', { name: 'Retry microphone' }));
    await waitFor(() => expect(updateStream.mock.calls.some(([s]) => s.getAudioTracks()[0] === retryMic2)).toBe(true));
    await waitFor(() => expect(server.replayStreams.at(-1)?.getAudioTracks()).toEqual([retryMic2]));
    expect(mic1.stop).toHaveBeenCalledTimes(1);
    expect(video.stop).not.toHaveBeenCalled();
    expect(server.relayStop).not.toHaveBeenCalled();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Capture Instant Replay' }).hasAttribute('disabled')).toBe(false));
    await user.click(screen.getByRole('button', { name: 'Capture Instant Replay' }));
    const replayElement = await screen.findByLabelText('Captured instant replay preview');
    Object.defineProperty(replayElement, 'captureStream', { value: () => replay });
    fireEvent.loadedMetadata(replayElement);
    const air = screen.getByRole('button', { name: 'Air Replay' });
    await waitFor(() => expect(air.hasAttribute('disabled')).toBe(false));
    await user.click(air);
    await waitFor(() => expect(updateStream.mock.calls.some(([s]) => s === replay)).toBe(true));
    const count = updateStream.mock.calls.length;
    await user.selectOptions(screen.getByLabelText('Audio Input'), 'none');
    await waitFor(() => expect((screen.getByLabelText('Audio Input') as HTMLSelectElement).value).toBe('none'));
    await waitFor(() => expect(server.replayStreams.at(-1)?.getAudioTracks()).toEqual([]));
    expect(updateStream.mock.calls.slice(count).every(([s]) => s === replay)).toBe(true);
    expect(replay.getAudioTracks()).toEqual([replayAudio]);
    await user.click(screen.getByRole('button', { name: 'Return to Live' }));
    await waitFor(() => expect(updateStream.mock.calls.some(([s]) =>
      s !== replay && s.getVideoTracks()[0] === video && s.getAudioTracks().length === 0)).toBe(true));
    await user.selectOptions(screen.getByLabelText('Audio Input'), '');
    await waitFor(() => expect(updateStream.mock.calls.some(([s]) => s.getAudioTracks()[0] === mic3)).toBe(true));
    await user.click(screen.getByRole('button', { name: 'Mute microphone' }));
    await waitFor(() => expect(server.replayStreams.at(-1)?.getAudioTracks()).toEqual([]));
    await user.click(screen.getByRole('button', { name: 'Air Replay' }));
    await screen.findByText('INSTANT REPLAY ON AIR');
    const beforeSwitch = updateStream.mock.calls.length;
    await user.selectOptions(screen.getByLabelText('Audio Input'), 'mic-1');
    await waitFor(() => expect(mic3.stop).toHaveBeenCalledTimes(1));
    expect(mic4.enabled).toBe(false);
    expect(updateStream.mock.calls.slice(beforeSwitch).every(([s]) => s === replay)).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Return to Live' }));
    await waitFor(() => expect(updateStream.mock.calls.some(([s]) =>
      s !== replay && s.getVideoTracks()[0] === video && s.getAudioTracks()[0] === mic4)).toBe(true));
    expect(camera.getAudioTracks()).toEqual([cameraAudio]);
    expect(cameraAudio.stop).not.toHaveBeenCalled();
    expect(video.stop).not.toHaveBeenCalled();
    expect(server.openRelay).toHaveBeenCalledTimes(1);
    expect(server.relayStop).not.toHaveBeenCalled();
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await user.click(screen.getByRole('link', { name: 'Dashboard link' }));
    let dialog = await screen.findByRole('dialog', { name: 'Broadcast in Progress' });
    await user.click(within(dialog).getByRole('button', { name: 'Stay Live' }));
    expect(screen.queryByRole('dialog', { name: 'Broadcast in Progress' })).toBeNull();
    expect(server.relayStop).not.toHaveBeenCalled();
    expect(server.end).not.toHaveBeenCalled();
    await router.navigate(-1);
    dialog = await screen.findByRole('dialog', { name: 'Broadcast in Progress' });
    server.end.mockRejectedValueOnce(new Error('Network failed'));
    await user.click(within(dialog).getByRole('button', { name: 'End Broadcast & Leave' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('Network failed');
    expect(screen.queryByText('Dashboard destination')).toBeNull();
    expect(server.relayStop).not.toHaveBeenCalled();
    let finish!: (value: TdtvBroadcastDirectoryEntry) => void;
    server.end.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(within(dialog).getByRole('button', { name: 'Retry End Broadcast & Leave' }));
    expect(screen.queryByText('Dashboard destination')).toBeNull();
    finish({ ...server.publication!, status: 'ENDED' });
    await screen.findByText('Dashboard destination');
    expect(server.relayStop).toHaveBeenCalledOnce();
  });
  it('creates a match, opens the real tournament broadcast hub, and reopens it from the dashboard', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/']}><Routes>
      <Route path="/" element={<Dashboard />} />
      <Route path="/match/new" element={<StandaloneMatchSetup />} />
      <Route path="/tournament/:id" element={<Tournament />} />
    </Routes><Location /></MemoryRouter>);
    await user.click(screen.getByRole('link', { name: /Broadcast a Match/ }));
    await user.type(screen.getByLabelText('Venue'), 'Hall');
    const names = screen.getAllByLabelText('Name');
    await user.type(names[0], 'Alice');
    await user.type(names[1], 'Bob');
    for (let i = 0; i < 3; i++) await user.click(screen.getByLabelText('Decrease player 1 race'));
    for (let i = 0; i < 2; i++) await user.click(screen.getByLabelText('Decrease player 2 race'));
    await user.click(screen.getByRole('button', { name: 'Start Broadcast' }));

    await screen.findByRole('heading', { name: 'Camera Hub' });
    expect(screen.queryByAltText('Promethean Games')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Broadcast Hub' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Microphone setup' })).toBeTruthy();
    expect(screen.getByLabelText('Audio Input')).toBeTruthy();
    expect(screen.getByText('Table 1: Alice vs. Bob')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Broadcast Preview' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Match Scoring' })).toBeTruthy();
    expect(screen.queryByRole('tablist', { name: 'Tournament workflow' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start Tournament' })).toBeNull();
    expect(screen.queryByLabelText('Tournament progress')).toBeNull();
    expect(screen.queryByText('Table coverage')).toBeNull();
    const scoring = within(screen.getByRole('region', { name: 'Match scoring' }));
    const alice = (await scoring.findByLabelText('Alice score 0')).parentElement!;
    const bob = scoring.getByLabelText('Bob score 0').parentElement!;
    expect(within(alice).getByText('Race to 2')).toBeTruthy();
    expect(within(bob).getByText('Race to 3')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show Player Intro' }));
    expect(await screen.findByRole('region', { name: 'Player introduction' })).toBeTruthy();
    await user.click(within(alice).getByRole('button', { name: '+ Add rack' }));
    await scoring.findByLabelText('Alice score 1');
    expect(screen.queryByRole('region', { name: 'Match scoreboard' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Hide Player Intro' }));
    expect(within(screen.getByRole('region', { name: 'Match scoreboard' })).getByLabelText('Alice score 1')).toBeTruthy();
    await user.click(within(bob).getByRole('button', { name: 'Set breaker' }));
    expect(within(bob).getByText(/Current breaker/)).toBeTruthy();
    expect(await within(screen.getByRole('region', { name: 'Match scoreboard' })).findByLabelText('Bob is breaking')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Undo last score' }));
    await scoring.findByLabelText('Alice score 0');
    await user.click(within(alice).getByRole('button', { name: '+ Add rack' }));
    await scoring.findByLabelText('Alice score 1');
    await user.click(within(alice).getByRole('button', { name: '− Remove rack' }));
    await scoring.findByLabelText('Alice score 0');
    await user.click(within(alice).getByRole('button', { name: '+ Add rack' }));
    await scoring.findByLabelText('Alice score 1');
    await user.click(within(alice).getByRole('button', { name: '+ Add rack' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm Winner' });
    await user.click(within(dialog).getByRole('button', { name: 'Confirm Winner' }));
    expect(await screen.findByText(/FINAL ·/)).toBeTruthy();
    expect(scoring.getByLabelText('Alice score 2')).toBeTruthy();
    const finalOverlay = screen.getByRole('region', { name: 'Match scoreboard' });
    expect(within(finalOverlay).getByText('FINAL')).toBeTruthy();
    expect(within(finalOverlay).getByLabelText('Alice winner')).toBeTruthy();
    expect(within(finalOverlay).queryByLabelText(/is breaking/)).toBeNull();
    expect(screen.queryByRole('button', { name: '+ Add rack' })).toBeNull();
    expect(await screen.findByText('Camera table: Table 1')).toBeTruthy();
    const id = server.row!.id;
    expect(screen.getByTestId('location').textContent).toContain(`/tournament/${id}`);
    const saved = db.getById(id)!;
    expect(saved.players.map((player) => player.displayName)).toEqual(['Alice', 'Bob']);
    expect(saved.matches).toHaveLength(1);
    expect(saved.matches[0].state).toBe('READY');
    expect(saved.tableAssignments?.['1']).toBe(saved.matches[0].id);
    expect(useTournamentStore.getState().currentTournament?.id).toBe(id);

    cleanup();
    db.setSyncRecord('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', null, id);
    render(<MemoryRouter initialEntries={['/']}><Routes>
      <Route path="/" element={<Dashboard />} />
      <Route path="/tournament/:id" element={<Tournament />} />
    </Routes><Location /></MemoryRouter>);
    const eventLink = await screen.findByRole('link', { name: /Alice vs. Bob/ });
    await user.click(eventLink);
    await screen.findByRole('heading', { name: 'Camera Hub' });
    expect(screen.getByText('Table 1: Alice vs. Bob')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('location').textContent).toContain(`/tournament/${id}`));
  });

  it('shows microphone setup in the standard tournament Broadcast Hub', async () => {
    const tournament = db.create('Standard event', 'SINGLE_ELIMINATION');
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={[`/tournament/${tournament.id}`]}><Routes>
      <Route path="/tournament/:id" element={<Tournament />} />
    </Routes></MemoryRouter>);
    await screen.findByText('Standard event');
    await user.click(screen.getByRole('button', { name: /Broadcast/ }));
    await screen.findByRole('heading', { name: 'Camera Hub' });
    expect(screen.getByRole('region', { name: 'Microphone setup' })).toBeTruthy();
    expect(screen.getByLabelText('Audio Input')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mute microphone' })).toBeTruthy();
  });

  it('attaches a missing snapshot and caches the authoritative projected result', async () => {
    const id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const details = {
      title: '', venue: 'Hall', city: '', state: '', scheduledStart: '2027-01-01T12:00:00Z',
      gameType: '9-Ball', payout: 'private', displayPayout: false,
      players: [{ name: 'Alice', comment: '', raceTo: 2 }, { name: 'Bob', comment: '', raceTo: 3 }],
      breakFormat: 'WINNER', openingBreaker: 0
    };
    server.row = { id, event_type: 'STANDALONE_MATCH', sync_revision: 4, sync_snapshot: null, sync_deleted_at: null };
    server.rpc.mockImplementation(async (name: string, args: Record<string, unknown> = {}) => {
      if (name === 'get_standalone_match') return { data: {
        tournamentId: id, details, status: 'COMPLETED', version: 5,
        score: { scores: [2, 1], breaker: 0, breakerRevision: 0, winner: 0, history: [] }
      }, error: null };
      if (name === 'save_director_tournament') {
        const snapshot = structuredClone(args.p_snapshot) as import('@/lib/tournament').Tournament;
        const match = snapshot.matches[0];
        match.state = 'COMPLETE';
        match.result = { winnerId: snapshot.players[0].id, loserId: snapshot.players[1].id, score: '2-1' };
        snapshot.status = 'COMPLETED';
        return { data: { status: 'saved', revision: 6, snapshot }, error: null };
      }
      throw new Error(`Unexpected RPC ${name}`);
    });
    await loadStandaloneTournament(id);
    expect(server.rpc).toHaveBeenCalledWith('save_director_tournament', expect.objectContaining({
      p_id: id, p_expected_revision: 4,
      p_snapshot: expect.not.objectContaining({ standaloneDetails: expect.anything() })
    }));
    expect(db.getById(id)?.matches[0].result?.score).toBe('2-1');
    expect(db.getById(id)?.sync?.revision).toBe(6);
  });

  it('uses the existing publication controller while scoring and ending a standalone broadcast', async () => {
    const id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const details: StoredStandaloneMatch['details'] = {
      title: 'Cash match', venue: 'Hall', city: '', state: '', scheduledStart: '2027-01-01T12:00:00Z',
      gameType: '9-Ball', payout: '', displayPayout: false,
      players: [{ name: 'Alice', comment: 'Guest', raceTo: 1 }, { name: 'Bob', comment: '', raceTo: 3 }],
      breakFormat: 'WINNER', openingBreaker: 0
    };
    const snapshot = prepareStandaloneTournament(id, details);
    snapshot.matches[0].state = 'READY';
    server.row = { id, event_type: 'STANDALONE_MATCH', sync_revision: 1, sync_snapshot: snapshot, sync_deleted_at: null };
    server.match = { tournamentId: id, details, status: 'SCHEDULED', version: 1,
      score: { scores: [0, 0], breaker: 0, breakerRevision: 0, winner: null, history: [] } };
    localStorage.setItem('tdiab_channel_registry', JSON.stringify([{
      id: 'channel-1', number: 1001, type: 'TD', status: 'ACTIVE', entityType: 'TD',
      entityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', entityName: 'Director channel', tier: 'PRO_PLUS', createdAt: '2027-01-01'
    }]));
    localStorage.setItem('tdiab_broadcast_runtime_config', JSON.stringify({
      channelId: 'channel-1', cameraId: 'remote-phone-1', connectedCameraIds: ['remote-phone-1'],
      cameraTableMap: { 'remote-phone-1': 1 }, streamStatus: 'STANDBY'
    }));
    const stopTrack = vi.fn();
    const track = { id: 'video', readyState: 'live', stop: stopTrack };
    broadcastHostSession.stream = { getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => [] } as unknown as MediaStream;
    server.phoneSessions = [{ cameraId: 'remote-phone-1', stream: broadcastHostSession.stream, status: 'connected',
      setPreviewState: vi.fn() } as unknown as import('@/lib/remoteCameraPairing').RemotePhoneCameraSession];
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    server.openRelay.mockImplementation(async (channelId: string, broadcastId: string, relaySessionId: string) => ({
      channelId, broadcastId, relaySessionId, stop: server.relayStop, subscribeHealth: () => () => undefined,
      updateOverlay: vi.fn().mockResolvedValue(undefined), updatePresentation: vi.fn().mockResolvedValue(undefined),
      updateStream: vi.fn().mockResolvedValue(undefined)
    }));
    server.relayStop.mockResolvedValue(undefined);
    server.goLive.mockImplementation(async () => {
      server.publication = { tournamentId: id, broadcastId: 'broadcast', relaySessionId: 'relay', channelId: 'channel-1',
        channelNumber: '1001', tournamentName: 'Cash match', venueName: 'Hall', format: '9-Ball',
        scheduledStart: null, timeZone: 'UTC', status: 'LIVE', publicInfo: {}, updatedAt: '2027-01-01',
        heartbeatAt: null, cameraAvailable: true };
      server.listeners.forEach((listener) => listener());
      return server.publication;
    });
    server.end.mockImplementation(async () => {
      server.publication = { ...server.publication!, status: 'ENDED' };
      server.listeners.forEach((listener) => listener());
      return server.publication;
    });
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={[`/tournament/${id}?standalone=1&prepare=1`]}><Routes>
      <Route path="/tournament/:id" element={<Tournament />} />
    </Routes></MemoryRouter>);
    await screen.findByLabelText('Alice score 0');
    const go = screen.getByRole('button', { name: 'Go live to TDTV channel' });
    await waitFor(() => expect(Array.from(document.querySelectorAll('.broadcast-readiness-chip')).map((item) => item.textContent)).toEqual([
      'Ready • Camera feed connected', 'Ready • Camera mapped to a table', 'Ready • Eligible TDTV channel assigned'
    ]));
    expect(go.hasAttribute('disabled')).toBe(false);
    await user.click(go);
    await user.click(screen.getByRole('checkbox', { name: /I agree this stream/ }));
    await user.click(screen.getByRole('button', { name: 'Confirm and go live' }));
    await waitFor(() => expect(server.goLive).toHaveBeenCalledWith(
      expect.objectContaining({ tournamentId: id, channelId: 'channel-1' }), { reuseStandaloneSession: true }
    ));
    await waitFor(() => expect(server.openRelay).toHaveBeenCalledTimes(1));
    await user.click(within(screen.getByLabelText('Alice score 0').parentElement!).getByRole('button', { name: '+ Add rack' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm Winner' });
    await user.click(within(dialog).getByRole('button', { name: 'Confirm Winner' }));
    expect(await screen.findByText(/FINAL ·/)).toBeTruthy();
    expect(server.end).not.toHaveBeenCalled();
    expect(server.relayStop).not.toHaveBeenCalled();
    expect(stopTrack).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'End broadcast' }));
    await waitFor(() => expect(server.end).toHaveBeenCalledWith('channel-1', 'broadcast'));
    await waitFor(() => expect(server.relayStop).toHaveBeenCalledTimes(1));
  });
});
