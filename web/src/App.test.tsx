import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppLayout, selectsBrowserRouter } from './App';

const state = vi.hoisted(() => ({
  portal: 'directors' as 'directors' | 'app' | 'players' | 'tdtv' | 'venue',
  requiresPasswordReset: false
}));

vi.mock('@/lib/portal', () => ({ resolvePortalTarget: () => state.portal }));
vi.mock('@/lib/auth', () => ({
  getCurrentUser: () => ({ id: 'guest-user', requiresPasswordReset: state.requiresPasswordReset }),
  initializeAuth: vi.fn(),
  subscribeToAuthChanges: vi.fn()
}));
vi.mock('@/lib/runtime', () => ({ getRuntimeStatus: () => ({ isReady: true }) }));
vi.mock('@/lib/touchClickGuard', () => ({ useTouchClickGuard: () => ({}) }));
vi.mock('@/store/tournamentStore', () => ({ useTournamentStore: () => ({ hydrate: vi.fn() }) }));
vi.mock('@/lib/tournamentSync', () => ({ scheduleTournamentSync: vi.fn(), startTournamentSync: vi.fn() }));
vi.mock('@/lib/broadcastDirectory', () => ({
  clearOwnedTdtvBroadcasts: vi.fn(),
  refreshOwnedTdtvBroadcasts: vi.fn(),
  startTdtvBroadcastDirectorySync: vi.fn()
}));
vi.mock('@/components/Navigation', () => ({ default: () => <div>Navigation</div> }));
vi.mock('@/pages/RequiredPasswordReset', () => ({ default: () => <div>Password reset</div> }));
vi.mock('@/components/PortalRouteGuard', () => ({ default: () => <div>Protected portal</div> }));
vi.mock('@/components/TournamentSyncStatus', () => ({ default: () => null }));
vi.mock('@/pages/CameraSender', async () => {
  const { useParams } = await import('react-router-dom');
  function CameraSender() {
    return <div>Camera link: {useParams().pairCode}</div>;
  }
  return { default: CameraSender };
});
vi.mock('@/pages/Dashboard', () => ({ default: () => null }));
vi.mock('@/pages/Tournament', () => ({ default: () => null }));
vi.mock('@/pages/TournamentSetup', () => ({ default: () => null }));
vi.mock('@/pages/Tournaments', () => ({ default: () => null }));
vi.mock('@/pages/Toc', () => ({ default: () => <div>ToC seasons</div> }));
vi.mock('@/pages/Workspace', () => ({ default: () => null }));
vi.mock('@/pages/BroadcastView', () => ({ default: () => null }));
vi.mock('@/pages/TdtvViewer', () => ({ default: () => null }));
vi.mock('@/pages/PublicEventPage', () => ({ default: () => <div>Public event page</div> }));
vi.mock('@/pages/PlayerAccountPage', () => ({ default: () => <div>Player dashboard</div> }));
vi.mock('@/pages/Login', () => ({ default: () => null }));
vi.mock('@/pages/PrivacyPolicy', () => ({ default: () => null }));
vi.mock('@/pages/TermsOfService', () => ({ default: () => <div>Terms document</div> }));
vi.mock('@/pages/AdminConsole', () => ({ default: () => null }));
vi.mock('@/pages/AccountPage', () => ({ default: () => null }));
vi.mock('@/pages/VenueDashboard', () => ({ default: () => <div>Venue dashboard</div> }));
vi.mock('@/pages/VenueProfile', () => ({ default: () => <div>Venue profile</div> }));
vi.mock('@/pages/VenueEvents', () => ({ default: () => <div>Venue events</div> }));
vi.mock('@/pages/VenueAdvertising', () => ({ default: () => <div>Venue advertising</div> }));

function renderPath(path: string) {
  return renderToStaticMarkup(
    <StaticRouter location={path}>
      <AppLayout />
    </StaticRouter>
  );
}

describe('camera link routing', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the director portal camera link without signing in', () => {
    vi.stubGlobal('window', { location: { hostname: 'app.watchtdtv.com' } });
    state.portal = 'directors';
    state.requiresPasswordReset = false;

    const markup = renderPath('/camera-link/JB3RFM');
    expect(markup).toContain('Camera link: JB3RFM');
    expect(markup).not.toContain('Protected portal');
    expect(markup).not.toContain('Navigation');
  });

  it('serves the terms document directly without director access or a password reset', () => {
    vi.stubGlobal('window', { location: { hostname: 'app.watchtdtv.com' } });
    state.portal = 'directors';
    state.requiresPasswordReset = true;

    const markup = renderPath('/terms-of-service');
    expect(markup).toContain('Terms document');
    expect(markup).not.toContain('Protected portal');
    expect(markup).not.toContain('Password reset');
    expect(markup).not.toContain('Navigation');
  });

  it('allows camera links through a pending password reset, but keeps other routes blocked', () => {
    vi.stubGlobal('window', { location: { hostname: 'app.watchtdtv.com' } });
    state.portal = 'directors';
    state.requiresPasswordReset = true;

    expect(renderPath('/camera-link/JB3RFM')).toContain('Camera link: JB3RFM');
    expect(renderPath('/camera-link/JB3RFM/extra')).toContain('Password reset');
    expect(renderPath('/tournaments')).toContain('Password reset');

    state.portal = 'app';
    expect(renderPath('/camera-link/JB3RFM')).toContain('Camera link: JB3RFM');
  });

  it('continues to protect director portal routes', () => {
    vi.stubGlobal('window', { location: { hostname: 'app.watchtdtv.com' } });
    state.portal = 'directors';
    state.requiresPasswordReset = false;

    expect(renderPath('/tournaments')).toContain('Protected portal');
    expect(renderPath('/toc')).toContain('Protected portal');
    expect(renderPath('/match/new')).toContain('Protected portal');
    expect(renderPath('/match/123')).toContain('Protected portal');
    expect(renderPath('/match/123/edit')).toContain('Protected portal');
  });

  it('exposes ToC seasons on the regular app route', () => {
    vi.stubGlobal('window', { location: { hostname: 'localhost' } });
    state.portal = 'app';
    state.requiresPasswordReset = false;
    expect(renderPath('/toc')).toContain('ToC seasons');
  });

  it('opens the player dashboard at the player portal root', () => {
    vi.stubGlobal('window', { location: { hostname: 'players.watchtdtv.com' } });
    state.portal = 'players';
    state.requiresPasswordReset = false;
    expect(renderPath('/')).toContain('Player dashboard');
    expect(renderPath('/account')).toContain('Player dashboard');
  });

  it('routes clean event links on initial navigation and refresh without breaking hash routes', () => {
    vi.stubGlobal('window', { location: { hostname: 'watchtdtv.com' } });
    state.portal = 'tdtv';
    state.requiresPasswordReset = false;
    expect(selectsBrowserRouter('tdtv', '/event/event-1')).toBe(true);
    expect(renderPath('/event/event-1')).toContain('Public event page');
    expect(selectsBrowserRouter('tdtv', '/')).toBe(false);
    expect(selectsBrowserRouter('tdtv', '/tdtv/channel/channel-1')).toBe(true);
  });

  it('uses the browser router for private participant links on the regular app', () => {
    expect(selectsBrowserRouter('app', '/participant-status')).toBe(true);
    expect(selectsBrowserRouter('app', '/')).toBe(false);
  });

  it('uses protected browser routes for the Venue Manager portal', () => {
    vi.stubGlobal('window', { location: { hostname: 'venue.watchtdtv.com' } });
    state.portal = 'venue';
    state.requiresPasswordReset = false;

    expect(selectsBrowserRouter('venue', '/venue/events')).toBe(true);
    expect(renderPath('/venue/events')).toContain('Protected portal');
    expect(renderPath('/')).toContain('Protected portal');
  });
});
