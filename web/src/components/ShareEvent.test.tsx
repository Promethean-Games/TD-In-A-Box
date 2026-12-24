// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SharePublicEvent } from './ShareEvent';
import { promotionalEventText, publicEventUrl, type PublicEvent } from '@/lib/publicEvent';

const event: PublicEvent = {
  id: 'event-1', eventType: 'STANDALONE_MATCH', title: 'Alice vs. Bob', scheduledStart: '2027-01-01T18:00:00Z',
  venue: 'Hall', location: 'Kyle, TX', gameType: '9-Ball',
  players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 7, score: 0 },
    { name: 'Bob', comment: '', raceTo: 9, score: 0 }],
  status: 'SCHEDULED', final: false, winner: null, channelId: null, broadcastId: null
};
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('public event sharing', () => {
  it('creates a stable channel-independent URL and promotional text without payout', () => {
    expect(publicEventUrl('event-1')).toBe('https://watchtdtv.com/event/event-1');
    expect(publicEventUrl(event.id)).toBe(publicEventUrl({ ...event, channelId: 'other', status: 'LIVE' }.id));
    const text = promotionalEventText(event);
    expect(text).toContain('9-Ball | Race to 7 / 9');
    expect(text).toContain('Hall • Kyle, TX');
    expect(text).not.toContain('payout');
  });
  it('copies links, copies promotional text, and invokes native sharing', async () => {
    const user = userEvent.setup();
    const copy = vi.fn().mockResolvedValue(undefined);
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    render(<SharePublicEvent event={event} />);
    await user.click(screen.getByRole('button', { name: 'Share Event' }));
    await user.click(screen.getByRole('button', { name: 'Copy Link' }));
    await waitFor(() => expect(copy).toHaveBeenCalledWith(publicEventUrl(event.id)));
    await user.click(screen.getByRole('button', { name: 'Copy promotional text' }));
    expect(copy).toHaveBeenLastCalledWith(promotionalEventText(event));
    await user.click(screen.getByRole('button', { name: 'Native Share' }));
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: publicEventUrl(event.id) }));
  });
  it('surfaces clipboard errors', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: vi.fn().mockRejectedValue(new Error('Clipboard access denied'))
    } });
    render(<SharePublicEvent event={event} />);
    await user.click(screen.getByRole('button', { name: 'Share Event' }));
    await user.click(screen.getByRole('button', { name: 'Copy Link' }));
    expect((await screen.findByRole('status')).textContent).toBe('Clipboard access denied');
  });
});
