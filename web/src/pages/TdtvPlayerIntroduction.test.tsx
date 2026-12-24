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
vi.mock('@/lib/usePublicStandaloneMatch', () => ({ usePublicStandaloneMatch: () => ({ record: null, error: '' }) }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); relay.callbacks.clear(); });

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
    act(() => relay.callbacks.get('a')?.({ mode: 'REPLAY', speed: 1, metadata: null, intro }));
    expect(screen.queryByRole('region', { name: 'Player introduction' })).toBeNull();
    act(() => relay.callbacks.get('a')?.({ mode: 'LIVE', speed: 1, metadata: null, intro }));
    expect(screen.getByRole('region', { name: 'Player introduction' })).toBeTruthy();
    await user.click(screen.getByRole('link', { name: 'Change channel' }));
    await waitFor(() => expect(relay.callbacks.has('b')).toBe(true));
    expect(screen.queryByRole('region', { name: 'Player introduction' })).toBeNull();
    act(() => relay.callbacks.get('a')?.({ mode: 'LIVE', speed: 1, metadata: null, intro }));
    expect(screen.queryByRole('region', { name: 'Player introduction' })).toBeNull();
  });
});
