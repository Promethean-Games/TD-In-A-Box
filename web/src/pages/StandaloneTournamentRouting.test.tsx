// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Dashboard from './Dashboard';
import StandaloneMatchSetup from './StandaloneMatchSetup';
import Tournament from './Tournament';
import { db } from '@/lib/tournament';
import { loadStandaloneTournament } from '@/lib/loadStandaloneTournament';
import { useTournamentStore } from '@/store/tournamentStore';

const server = vi.hoisted(() => ({
  row: null as null | { id: string; event_type: string; sync_revision: number; sync_snapshot: unknown; sync_deleted_at: null },
  match: null as null | object,
  rpc: vi.fn(),
  from: vi.fn(),
  getSession: vi.fn()
}));
vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: false,
  supabase: { rpc: server.rpc, from: server.from, auth: { getSession: server.getSession } }
}));

function Location() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}{location.search}</div>;
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  localStorage.clear();
  localStorage.setItem('tdiab_current_user', JSON.stringify({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Director', email: 'director@example.test',
    role: 'TD', tier: 'PRO_PLUS', status: 'ACTIVE', verified: true, venueIds: []
  }));
  db.refreshFromStorage();
  useTournamentStore.setState({ tournaments: [], currentTournament: null, error: null, loading: false });
  server.row = null;
  server.match = null;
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
        tournamentId: args.p_id, details: standaloneDetails, status: 'SCHEDULED', version: 1,
        score: { scores: [0, 0], breaker: 0, breakerRevision: 0, winner: null, history: [] }
      };
      return { data: { status: 'saved', revision: 1, snapshot }, error: null };
    }
    if (name === 'get_my_open_standalone_matches') return { data: server.match ? [server.match] : [], error: null };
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
    await user.click(screen.getByRole('button', { name: 'Start Broadcast' }));

    await screen.findByRole('heading', { name: 'Camera Hub' });
    expect(screen.getByText('Table 1: Alice vs. Bob')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Broadcast Preview' })).toBeTruthy();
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
});
