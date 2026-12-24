// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countdown } from './PublicEventPage';
import PublicEventPage from './PublicEventPage';
import * as events from '@/lib/publicEvent';
import type { PublicEvent } from '@/lib/publicEvent';

vi.mock('@/pages/TdtvViewer', () => ({ default: ({ eventChannelId }: { eventChannelId: string }) =>
  <div>Live viewer: {eventChannelId}</div> }));
const event: PublicEvent = {
  id: 'match', eventType: 'STANDALONE_MATCH', title: 'Alice vs. Bob', scheduledStart: '2099-01-01T18:00:00Z',
  venue: 'Hall', location: 'Kyle, TX', gameType: '9-Ball',
  players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 7, score: 7 },
    { name: 'Bob', comment: '', raceTo: 9, score: 5 }],
  status: 'SCHEDULED', final: false, winner: null, channelId: null, broadcastId: null
};
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });
function open() {
  render(<MemoryRouter initialEntries={['/event/match']}><Routes>
    <Route path="/event/:eventId" element={<PublicEventPage />} />
  </Routes></MemoryRouter>);
}

describe('permanent public event page', () => {
  it('counts down and switches to awaiting broadcast', () => {
    expect(countdown('2027-01-01T00:00:00Z', Date.parse('2026-12-31T23:59:30Z'))).toBe('Starts in 0h 0m 30s');
    expect(countdown('2027-01-01T00:00:00Z', Date.parse('2027-01-01T00:00:00Z'))).toBe('Awaiting Broadcast');
  });
  it('shows scheduled details, switches to live and follows channel reassignment at the same route', async () => {
    vi.useFakeTimers();
    const get = vi.spyOn(events, 'getPublicEvent').mockResolvedValueOnce(event)
      .mockResolvedValueOnce({ ...event, status: 'LIVE', channelId: 'one', broadcastId: 'b' })
      .mockResolvedValue({ ...event, status: 'LIVE', channelId: 'two', broadcastId: 'b' });
    open();
    await act(async () => {});
    expect(screen.getByText('Fargo 503')).toBeTruthy();
    expect(screen.getByText('Race to 9')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(15000); });
    expect(screen.getByText('Live viewer: one')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(15000); });
    expect(screen.getByText('Live viewer: two')).toBeTruthy();
    expect(get).toHaveBeenCalledTimes(3);
  });
  it('shows final scores and winner without promising a recording', async () => {
    vi.spyOn(events, 'getPublicEvent').mockResolvedValue({ ...event, status: 'ENDED', final: true, winner: 0 });
    open();
    expect(await screen.findByText('Event concluded')).toBeTruthy();
    expect(screen.getByText('Final score: 7 · Winner')).toBeTruthy();
    expect(screen.queryByText(/watch recording/i)).toBeNull();
  });
  it('does not disclose private or cancelled events', async () => {
    vi.spyOn(events, 'getPublicEvent').mockResolvedValue(null);
    open();
    expect(await screen.findByText('Event unavailable')).toBeTruthy();
    expect(screen.queryByText(event.title)).toBeNull();
  });
});
