// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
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
  phoneSessions: [] as import('@/lib/remoteCameraPairing').RemotePhoneCameraSession[]
}));
vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: false,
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

function Location() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}{location.search}</div>;
}

beforeEach(() => {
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
  server.listeners.clear();
  broadcastHostSession.stream = null;
  broadcastHostSession.relay = null;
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
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe('standalone tournament routing', () => {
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
    expect(screen.getByRole('region', { name: 'Microphone setup' })).toBeTruthy();
    expect(screen.getByLabelText('Audio Input')).toBeTruthy();
    expect(screen.getByText('Table 1: Alice vs. Bob')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Broadcast Preview' })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Match Scoring' })).toBeTruthy();
    expect(screen.queryByRole('tablist', { name: 'Tournament workflow' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start Tournament' })).toBeNull();
    expect(screen.queryByLabelText('Tournament progress')).toBeNull();
    expect(screen.queryByText('Table coverage')).toBeNull();
    const alice = (await screen.findByLabelText('Alice score 0')).parentElement!;
    const bob = screen.getByLabelText('Bob score 0').parentElement!;
    expect(within(alice).getByText('Race to 2')).toBeTruthy();
    expect(within(bob).getByText('Race to 3')).toBeTruthy();
    await user.click(within(alice).getByRole('button', { name: '+ Add rack' }));
    await screen.findByLabelText('Alice score 1');
    await user.click(within(bob).getByRole('button', { name: 'Set breaker' }));
    expect(within(bob).getByText(/Current breaker/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Undo last score' }));
    await screen.findByLabelText('Alice score 0');
    await user.click(within(alice).getByRole('button', { name: '+ Add rack' }));
    await screen.findByLabelText('Alice score 1');
    await user.click(within(alice).getByRole('button', { name: '− Remove rack' }));
    await screen.findByLabelText('Alice score 0');
    await user.click(within(alice).getByRole('button', { name: '+ Add rack' }));
    await screen.findByLabelText('Alice score 1');
    await user.click(within(alice).getByRole('button', { name: '+ Add rack' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm Winner' });
    await user.click(within(dialog).getByRole('button', { name: 'Confirm Winner' }));
    expect(await screen.findByText(/FINAL ·/)).toBeTruthy();
    expect(screen.getByLabelText('Alice score 2')).toBeTruthy();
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
    expect(screen.getByRole('button', { name: 'Mute setup microphone' })).toBeTruthy();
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
      channelId, broadcastId, relaySessionId, stop: server.relayStop,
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
