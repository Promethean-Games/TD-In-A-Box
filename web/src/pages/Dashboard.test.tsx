import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it, vi } from 'vitest';
import Dashboard from './Dashboard';

vi.mock('@/lib/auth', () => ({
  getCurrentUser: () => ({ id: 'director', name: 'Taylor', role: 'TD', tier: 'PRO' }),
  getUserTierLabel: () => 'Pro'
}));
vi.mock('@/components/DirectorWelcomeModal', () => ({ default: () => null }));
vi.mock('@/lib/conversionAnalytics', () => ({ trackConversion: vi.fn() }));
vi.mock('@/store/tournamentStore', () => ({
  useTournamentStore: () => ({
    tournaments: [
      { id: 'live', name: 'Live event', format: 'SINGLE_ELIMINATION', status: 'ACTIVE', players: [{}, {}] },
      { id: 'done', name: 'Completed event', format: 'SINGLE_ELIMINATION', status: 'COMPLETED', players: [{}] },
      { id: 'template', name: 'Template', status: 'DRAFT', isTemplate: true, players: [] }
    ],
    fetchTournaments: vi.fn(), loading: false
  })
}));

describe('director dashboard', () => {
  it('shows actual director and tournament data without sample metrics or events', () => {
    const markup = renderToStaticMarkup(<StaticRouter location="/"><Dashboard /></StaticRouter>);
    expect(markup).toContain('Welcome back, Taylor.');
    expect(markup).toContain('images/tdtv-header-logo.png');
    expect(markup).toContain('Live Billiards Tournaments');
    expect(markup).toContain('Live event');
    expect(markup).not.toContain('Completed event');
    expect(markup).not.toContain('Round 16');
    expect(markup).not.toContain('2,841');
    expect(markup).not.toContain('Alan');
    expect(markup).toContain('href="/toc"');
    expect(markup).toContain('href="/match/new"');
    expect(markup).toContain('Broadcast a Match');
    expect(markup).toContain('Player Entries');
  });
});
