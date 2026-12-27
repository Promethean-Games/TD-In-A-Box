import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { getCurrentUser, getUserTierLabel, hasPermission } from '@/lib/auth';
import './Navigation.css';
import { trackConversion } from '@/lib/conversionAnalytics';
import { getPublicAssetPath } from '@/lib/appPaths';
import { resolvePortalTarget } from '@/lib/portal';

export default function Navigation() {
  const location = useLocation();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const currentUser = getCurrentUser();
  const isPlatformAdmin = currentUser.role === 'PLATFORM_ADMIN';
  const isVenuePortal = resolvePortalTarget(
    window.location.hostname,
    import.meta.env.VITE_PORTAL_TARGET
  ) === 'venue';
  const isSignedIn = currentUser.id !== 'guest-user';

  useEffect(() => {
    setIsMenuOpen(false);
  }, [location.pathname]);

  const isActive = (paths: string[]) => {
    return paths.some((path) =>
      path === '/'
        ? location.pathname === '/'
        : location.pathname === path || location.pathname.startsWith(`${path}/`)
    )
      ? 'active'
      : '';
  };

  return (
    <header className="global-nav">
      <div className="global-nav__inner">
        <Link to={isPlatformAdmin ? '/admin' : '/'} className="global-nav__brand">
          <span className="global-nav__brand-lockup">
            <img src={getPublicAssetPath('images/tdtv-header-logo.png')} alt="TDTV" />
            <small>Live Billiards Tournaments</small>
          </span>
        </Link>

        <button
          type="button"
          className="global-nav__menu-toggle"
          aria-expanded={isMenuOpen}
          aria-controls="global-primary-navigation"
          onClick={() => setIsMenuOpen((open) => !open)}
        >
          {isMenuOpen ? 'Close menu' : 'Menu'}
        </button>

        <nav
          id="global-primary-navigation"
          className={`global-nav__links${isMenuOpen ? ' is-open' : ''}`}
          aria-label="Primary navigation"
        >
          {isVenuePortal ? (
            <>
              <Link className={isActive(['/'])} aria-current={location.pathname === '/' ? 'page' : undefined} to="/">Overview</Link>
              <Link className={isActive(['/venue/events'])} to="/venue/events">Event History</Link>
              <Link className={isActive(['/tournaments', '/tournament'])} to="/tournaments">Tournaments &amp; Matches</Link>
              <Link className={isActive(['/tv-guide', '/broadcast'])} to="/tv-guide">Broadcast Hub</Link>
              <Link className={isActive(['/venue/profile'])} to="/venue/profile">Venue Profile</Link>
              {currentUser.role === 'VENUE_ADMIN' && <Link className={isActive(['/venue/advertising'])} to="/venue/advertising">Branding &amp; Advertising</Link>}
            </>
          ) : isPlatformAdmin ? (
            <>
              <Link className={isActive(['/admin'])} aria-current={isActive(['/admin']) ? 'page' : undefined} to="/admin">Overview</Link>
              <Link className={isActive(['/admin', '/tournaments'])} aria-current={isActive(['/admin', '/tournaments']) ? 'page' : undefined} to="/admin">Tournaments</Link>
              <Link className={isActive(['/tv-guide', '/broadcast'])} aria-current={isActive(['/tv-guide', '/broadcast']) ? 'page' : undefined} to="/tv-guide">TDTV</Link>
            </>
          ) : (
            <>
              <Link className={isActive(['/'])} aria-current={location.pathname === '/' ? 'page' : undefined} to="/">Overview</Link>
              <Link className={isActive(['/tournaments', '/tournament'])} aria-current={isActive(['/tournaments', '/tournament']) ? 'page' : undefined} to="/tournaments">Tournaments</Link>
              <Link className={isActive(['/broadcast', '/tv-guide'])} aria-current={isActive(['/broadcast', '/tv-guide']) ? 'page' : undefined} to="/tv-guide">TDTV</Link>
              {currentUser.role === 'VENUE_ADMIN' && <Link className={isActive(['/venue/advertising'])} to="/venue/advertising">Branding &amp; Advertising</Link>}
            </>
          )}
          {hasPermission(currentUser, 'platform.manage_users') && !isPlatformAdmin && (
            <Link className={isActive(['/admin'])} aria-current={isActive(['/admin']) ? 'page' : undefined} to="/admin">Admin Console</Link>
          )}
          {isSignedIn && currentUser.role !== 'PLATFORM_ADMIN' && currentUser.tier === 'BASIC' && (
            <Link className="global-nav__upgrade" to="/account?section=billing&origin=navigation&feature=general"
              onClick={() => trackConversion('upgrade_button_clicked', 'navigation', 'general')}>Upgrade to Pro+</Link>
          )}
          <Link
            className={isActive([isSignedIn ? '/account' : '/login'])}
            aria-current={isActive([isSignedIn ? '/account' : '/login']) ? 'page' : undefined}
            to={isSignedIn ? '/account' : '/login'}
          >
            {isSignedIn ? 'Account' : 'Sign In'}
          </Link>
        </nav>

        <div className="global-nav__meta">
          <span className={`tier-pill ${isPlatformAdmin ? 'tier-pill--platform-admin' : ''}`}>
            {getUserTierLabel(currentUser)}
          </span>
        </div>
      </div>
    </header>
  );
}
