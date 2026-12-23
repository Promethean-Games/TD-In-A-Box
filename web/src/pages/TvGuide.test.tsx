import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it, vi } from 'vitest';
import TvGuide from './TvGuide';

vi.mock('@/store/tournamentStore', () => ({
  useTournamentStore: () => ({ tournaments: [] })
}));

vi.mock('@/lib/broadcast', () => ({
  deriveBroadcastChannelsFromTournaments: () => [{
    id: 'channel-123',
    number: '1',
    name: 'Featured Table',
    now: 'Live match',
    next: 'Next match',
    status: 'LIVE',
    route: 'https://watchtdtv.com/#/tdtv/channel/channel-123'
  }],
  isWatchableTdtvChannel: () => true,
  subscribeToBroadcastPublications: vi.fn()
}));

describe('TV guide links', () => {
  it('opens the featured broadcast and guide channels in new tabs', () => {
    const markup = renderToStaticMarkup(<StaticRouter location="/tv-guide"><TvGuide /></StaticRouter>);
    const links = markup.match(/<a\b[^>]*href="https:\/\/watchtdtv\.com\/#\/tdtv\/channel\/channel-123"[^>]*>/g);
    expect(links).toHaveLength(2);
    for (const link of links ?? []) {
      expect(link).toContain('target="_blank"');
      expect(link).toContain('rel="noopener noreferrer"');
    }
  });
});
