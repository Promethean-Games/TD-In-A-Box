// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TdtvViewer from './TdtvViewer';
import * as broadcast from '@/lib/broadcast';
import * as directory from '@/lib/broadcastDirectory';
import type { ReplayPresentationState } from '@/lib/liveRelay';
import type { BroadcastPublication } from '@/lib/broadcast';
import type { TdtvBroadcastDirectoryEntry } from '@/lib/broadcastDirectory';

const relay = vi.hoisted(() => ({ callbacks: new Map<string, (state: ReplayPresentationState) => void>(), stop: vi.fn() }));
const match = vi.hoisted(() => ({ score: 2 }));
vi.mock('@/lib/liveRelay', () => ({
  createViewerChannelRelay: async (id: string, _stream: unknown, _error: unknown, _camera: unknown, _diagnostic: unknown,
    presentation: (state: ReplayPresentationState) => void) => {
    relay.callbacks.set(id, presentation);
    return { channelId: id, stop: relay.stop };
  }
}));
vi.mock('@/lib/tdtvLobby', () => ({ isCompletedTdtvChannel: vi.fn().mockResolvedValue(false), loadLobbyConfiguration: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ isSupabaseConfigured: false, supabase: null }));
vi.mock('@/components/TdtvChat', () => ({ default: () => null }));
vi.mock('@/components/TdtvBracket', () => ({ default: () => null }));
vi.mock('@/lib/useTdBroadcastLogos', () => ({ useTdBroadcastLogos: () => null }));
vi.mock('@/lib/usePublicStandaloneMatch', () => ({ usePublicStandaloneMatch: () => ({ record: {
  tournamentId: 'event', version: 1, data: { gameType: '9-Ball', status: 'IN_PROGRESS', breaker: 1, winner: null,
    players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 7, score: match.score },
      { name: 'Bob', comment: '', raceTo: 9, score: 1 }] }
}, error: '' }) }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); relay.callbacks.clear(); match.score = 2; });

describe('viewer introductions', () => {
  it('displays synchronized state, suppresses replay, and clears on channel changes', async () => {
    vi.spyOn(broadcast, 'getBroadcastPublicationByChannelId').mockImplementation((id) => id !== 'a' && id !== 'b' ? null : ({
      channelId: id, broadcastId: `broadcast-${id}`, relaySessionId: `session-${id}`,
      tournamentId: `event-${id}`, status: 'LIVE', streamUrl: '', players: []
    } as unknown as BroadcastPublication));
    vi.spyOn(directory, 'getTdtvBroadcastByChannelId').mockReturnValue({ status: 'LIVE' } as TdtvBroadcastDirectoryEntry);
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/tdtv/channel/a']}>
      <Link to="/tdtv/channel/b">Change channel</Link>
      <Routes><Route path="/tdtv/channel/:channelId" element={<TdtvViewer />} /></Routes>
    </MemoryRouter>);
    await waitFor(() => expect(relay.callbacks.has('a')).toBe(true));
    const intro = { startedAt: Date.now() - 3_000, expiresAt: Date.now() + 7_000, gameType: '9-Ball',
      players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 7 }, { name: 'Bob', comment: '', raceTo: 9 }] as
        [{ name: string; comment: string; raceTo: number }, { name: string; comment: string; raceTo: number }] };
    act(() => relay.callbacks.get('a')?.({ mode: 'LIVE', speed: 1, metadata: null, intro }));
    expect(await screen.findByRole('region', { name: 'Player introduction' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Match scoreboard' })).toBeNull();
    match.score = 3;
    act(() => relay.callbacks.get('a')?.({ mode: 'LIVE', speed: 1, metadata: null, intro: null }));
    expect(screen.getByLabelText('Alice score 3')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Player introduction' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Match scoreboard' }).textContent).toContain('Fargo 503');
    act(() => relay.callbacks.get('a')?.({ mode: 'LIVE', speed: 1, metadata: null, intro }));
    act(() => relay.callbacks.get('a')?.({ mode: 'REPLAY', speed: 1, metadata: null, intro }));
    expect(screen.queryByRole('region', { name: 'Player introduction' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Match scoreboard' })).toBeNull();
    const historical = { tournamentId: 'event-a', tournamentName: 'Match', matchId: null, channelId: 'a',
      tableNumber: null, round: null, stage: null, players: [{ id: 'a', name: 'Alice', score: 1 }, { id: 'b', name: 'Bob', score: 1 }] as
        [{ id: string; name: string; score: number }, { id: string; name: string; score: number }],
      raceTo: null, matchStatus: null,
      standalone: { revision: 1, gameType: '9-Ball' as const, status: 'IN_PROGRESS' as const, breaker: 0 as const, winner: null,
        players: [{ name: 'Alice', raceTo: 7, score: 1 }, { name: 'Bob', raceTo: 9, score: 1 }] as
          [{ name: string; raceTo: number; score: number }, { name: string; raceTo: number; score: number }] } };
    act(() => relay.callbacks.get('a')?.({ mode: 'REPLAY', speed: 1, metadata: historical, intro }));
    expect(screen.getByText('INSTANT REPLAY')).toBeTruthy();
    expect(screen.getByLabelText('Alice score 1')).toBeTruthy();
    expect(screen.getByLabelText('Alice is breaking')).toBeTruthy();
    expect(screen.queryByLabelText('Alice score 3')).toBeNull();
    act(() => relay.callbacks.get('a')?.({ mode: 'REPLAY', speed: 1, metadata: { ...historical, standalone: {
      ...historical.standalone, revision: 2, breaker: 1, players: [{ ...historical.standalone.players[0], score: 2 }, historical.standalone.players[1]]
    } }, intro }));
    expect(screen.getByLabelText('Alice score 2')).toBeTruthy();
    expect(screen.getByLabelText('Bob is breaking')).toBeTruthy();
    act(() => relay.callbacks.get('a')?.({ mode: 'LIVE', speed: 1, metadata: null, intro: null }));
    expect(screen.getByLabelText('Alice score 3')).toBeTruthy();
    expect(screen.queryByText('INSTANT REPLAY')).toBeNull();
    act(() => relay.callbacks.get('a')?.({ mode: 'LIVE', speed: 1, metadata: null, intro }));
    expect(screen.getByRole('region', { name: 'Player introduction' })).toBeTruthy();
    const expiring = { ...intro, expiresAt: Date.now() + 80 };
    act(() => relay.callbacks.get('a')?.({ mode: 'LIVE', speed: 1, metadata: null, intro: expiring }));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Match scoreboard' })).toBeTruthy());
    expect(screen.queryByRole('region', { name: 'Player introduction' })).toBeNull();
    act(() => relay.callbacks.get('a')?.({ mode: 'LIVE', speed: 1, metadata: null, intro }));
    await user.click(screen.getByRole('link', { name: 'Change channel' }));
    await waitFor(() => expect(relay.callbacks.has('b')).toBe(true));
    expect(screen.queryByRole('region', { name: 'Player introduction' })).toBeNull();
    act(() => relay.callbacks.get('a')?.({ mode: 'LIVE', speed: 1, metadata: null, intro }));
    expect(screen.queryByRole('region', { name: 'Player introduction' })).toBeNull();
  });
});
