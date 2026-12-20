import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it, vi } from 'vitest';
import Navigation from './Navigation';

vi.mock('@/lib/auth', () => ({
  getCurrentUser: () => ({ id: 'guest-user', role: 'USER' }),
  getUserTierLabel: () => 'Guest',
  hasPermission: () => false
}));

describe('Navigation', () => {
  it('renders an accessible collapsed-menu control and the existing route links', () => {
    const markup = renderToStaticMarkup(
      <StaticRouter location="/">
        <Navigation />
      </StaticRouter>
    );

    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('aria-controls="global-primary-navigation"');
    expect(markup).toContain('href="/tournaments"');
    expect(markup).toContain('aria-label="Primary navigation"');
    expect(markup).toContain('images/tdtv-header-logo.png');
    expect(markup).toContain('Live Billiards Tournaments');
    expect(markup).not.toContain('TD in a Box');

    const tournamentMarkup = renderToStaticMarkup(
      <StaticRouter location="/tournaments">
        <Navigation />
      </StaticRouter>
    );
    expect(tournamentMarkup).toContain('<a class="active" aria-current="page" href="/tournaments">');
    expect(tournamentMarkup).toContain('<a class="" href="/">Overview</a>');
  });
});
