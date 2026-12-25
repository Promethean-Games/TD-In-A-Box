// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TdtvViewer from './TdtvViewer';
import * as broadcast from '@/lib/broadcast';
import * as scheduled from '@/lib/tdtvEventSchedule';
import type { BroadcastChannel, BroadcastPublication } from '@/lib/broadcast';
import type { ScheduledEvent } from '@/lib/tdtvEventSchedule';

vi.mock('@/lib/supabase', () => ({ isSupabaseConfigured: false, supabase: null }));
vi.mock('@/lib/liveRelay', () => ({ createViewerChannelRelay: vi.fn().mockResolvedValue({ stop: vi.fn() }) }));
vi.mock('@/components/TdtvChat', () => ({ default: () => null }));
vi.mock('@/components/TdtvBracket', () => ({ default: () => null }));
vi.mock('@/lib/useTdBroadcastLogos', () => ({ useTdBroadcastLogos: () => null }));
vi.mock('@/lib/usePublicStandaloneMatch', () => ({ usePublicStandaloneMatch: () => ({ record: null, error: '' }) }));

const event: ScheduledEvent = {
  tournamentId: 'match', eventType: 'STANDALONE_MATCH', title: 'Alice vs. Bob',
  scheduledStart: '2099-01-01T18:00:00Z', venue: 'Hall', location: 'Kyle, TX',
  gameType: '9-Ball', players: [{ name: 'Alice', raceTo: 7 }, { name: 'Bob', raceTo: 9 }],
  channelId: null, broadcastId: null, status: 'SCHEDULED'
};

function Location() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('scheduled events in the existing Guide', () => {
  it('shows an interrupted event and opens its recovered live channel automatically', async () => {
    let active = false;
    const interrupted: ScheduledEvent = { ...event, status: 'INTERRUPTED', channelId: 'channel-1', broadcastId: 'broadcast-1' };
    const liveChannel: BroadcastChannel = {
      id: 'channel-1', number: '17', name: event.title, status: 'LIVE', now: '', next: '', route: '',
      venue: 'Hall', location: 'Kyle', format: '9-Ball', round: '', watching: 0,
      players: [{ id: 'a', name: 'Alice', score: 0 }, { id: 'b', name: 'Bob', score: 0 }]
    };
    vi.spyOn(scheduled, 'getScheduledEvents').mockResolvedValue([interrupted]);
    vi.spyOn(broadcast, 'deriveBroadcastChannelsFromTournaments').mockImplementation(() => active ? [liveChannel] : []);
    vi.spyOn(broadcast, 'isWatchableTdtvChannel').mockReturnValue(true);
    vi.spyOn(broadcast, 'getBroadcastPublicationByChannelId').mockImplementation(() => active ?
      { broadcastId: 'broadcast-1', channelId: 'channel-1', status: 'LIVE', tournamentId: 'match' } as BroadcastPublication : null);
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/tv-guide']}><Routes>
      <Route path="/tv-guide" element={<TdtvViewer />} />
      <Route path="/tdtv/channel/:channelId" element={<TdtvViewer />} />
    </Routes><Location /></MemoryRouter>);
    const rail = screen.getByRole('complementary', { name: 'Tournament schedule' });
    await user.click(await within(rail).findByRole('button', { name: /Alice vs. Bob/ }));
    expect(screen.getByText('Broadcast interrupted')).toBeTruthy();
    expect(screen.getByText('Attempting to reconnect…')).toBeTruthy();
    expect(screen.queryByText('This event has not started broadcasting.')).toBeNull();
    active = true;
    act(() => window.dispatchEvent(new Event('tdiab:tdtv-directory-changed')));
    expect(screen.getByTestId('location').textContent).toBe('/tdtv/channel/channel-1');
  });

  it('shows details without a video player and transitions to a single live card', async () => {
    let active = false;
    const liveChannel: BroadcastChannel = {
      id: 'channel-1', number: '17', name: event.title, status: 'LIVE', now: '', next: '', route: '',
      venue: 'Hall', location: 'Kyle', format: '9-Ball', round: '', watching: 0,
      players: [{ id: 'a', name: 'Alice', score: 0 }, { id: 'b', name: 'Bob', score: 0 }]
    };
    vi.spyOn(scheduled, 'getScheduledEvents').mockResolvedValue([event]);
    vi.spyOn(broadcast, 'deriveBroadcastChannelsFromTournaments').mockImplementation(() => active ? [liveChannel] : []);
    vi.spyOn(broadcast, 'isWatchableTdtvChannel').mockReturnValue(true);
    vi.spyOn(broadcast, 'getBroadcastPublicationByChannelId').mockImplementation(() => active ?
      { broadcastId: 'broadcast-1', channelId: 'channel-1', status: 'LIVE', tournamentId: 'match' } as BroadcastPublication : null);
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/tv-guide']}><Routes>
      <Route path="/tv-guide" element={<TdtvViewer />} />
      <Route path="/tdtv/channel/:channelId" element={<TdtvViewer />} />
    </Routes><Location /></MemoryRouter>);
    const rail = screen.getByRole('complementary', { name: 'Tournament schedule' });
    const card = await within(rail).findByRole('button', { name: /Alice vs. Bob/ });
    expect(card.textContent).toContain('Race to 7 / 9');
    expect(card.textContent).toContain('Kyle, TX');
    await user.click(card);
    expect(screen.getByText('This event has not started broadcasting.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share Event' })).toBeNull();
    expect(document.querySelector('video')).toBeNull();
    active = true;
    act(() => window.dispatchEvent(new Event('tdiab:tdtv-directory-changed')));
    expect(within(rail).getAllByRole('button', { name: /Alice vs. Bob/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Watch Live' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Watch Live' }));
    expect(screen.getByTestId('location').textContent).toBe('/tdtv/channel/channel-1');
  });
});
