import { createBrowserRouter, createHashRouter, RouterProvider, Routes, Route, useLocation, Navigate, matchPath } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useTournamentStore } from '@/store/tournamentStore';
import { getCurrentUser, initializeAuth, subscribeToAuthChanges } from '@/lib/auth';
import { getRuntimeStatus } from '@/lib/runtime';
import { useTouchClickGuard } from '@/lib/touchClickGuard';
import Navigation from '@/components/Navigation';
import RequiredPasswordReset from '@/pages/RequiredPasswordReset';
import PortalRouteGuard from '@/components/PortalRouteGuard';
import TournamentSyncStatus from '@/components/TournamentSyncStatus';
import { scheduleTournamentSync, startTournamentSync } from '@/lib/tournamentSync';
import { stopTournamentCameraPresenceForOtherUser } from '@/lib/tournamentCameraPresence';

// Pages
import Dashboard from '@/pages/Dashboard';
import Tournament from '@/pages/Tournament';
import TournamentSetup from '@/pages/TournamentSetup';
import StandaloneMatchSetup from '@/pages/StandaloneMatchSetup';
import LegacyMatchRedirect from '@/pages/LegacyMatchRedirect';
import Tournaments from '@/pages/Tournaments';
import Toc from '@/pages/Toc';
import Workspace from '@/pages/Workspace';
import BroadcastView from '@/pages/BroadcastView';
import CameraSender from '@/pages/CameraSender';
import TdtvViewer from '@/pages/TdtvViewer';
import PublicEventPage from '@/pages/PublicEventPage';
import Login from '@/pages/Login';
import ViewerLogin from '@/pages/ViewerLogin';
import PlayerAccountPage from '@/pages/PlayerAccountPage';
import PrivacyPolicy from '@/pages/PrivacyPolicy';
import TermsOfService from '@/pages/TermsOfService';
import AdminConsole from '@/pages/AdminConsole';
import AccountPage from '@/pages/AccountPage';
import VenueAdvertising from '@/pages/VenueAdvertising';
import VenueDashboard from '@/pages/VenueDashboard';
import VenueProfile from '@/pages/VenueProfile';
import VenueEvents from '@/pages/VenueEvents';
import ParticipantStatus from '@/pages/ParticipantStatus';
import JoinTournament from '@/pages/JoinTournament';
import TournamentDirectory from '@/pages/TournamentDirectory';
import MyTournaments from '@/pages/MyTournaments';
import { resolvePortalTarget } from '@/lib/portal';
import {
  clearOwnedTdtvBroadcasts,
  refreshOwnedTdtvBroadcasts,
  startTdtvBroadcastDirectorySync
} from '@/lib/broadcastDirectory';

import './App.css';

let appRouter: ReturnType<typeof createBrowserRouter> | null = null;

export function selectsBrowserRouter(portal: ReturnType<typeof resolvePortalTarget>, pathname: string): boolean {
  return pathname === '/participant-status' || portal === 'directors' || portal === 'admin' || portal === 'venue' ||
    (portal === 'tdtv' && (/^\/(?:event|tdtv\/channel|tv-guide\/channel|channel|join|venue|director)\//.test(pathname) ||
      pathname === '/my-tournaments'));
}

function App() {
  const { hydrate } = useTournamentStore();
  const [, setAuthVersion] = useState(0);
  const [cameraPresenceError, setCameraPresenceError] = useState('');
  const portalTarget = resolvePortalTarget(
    window.location.hostname,
    import.meta.env.VITE_PORTAL_TARGET ??
      (import.meta.env.VITE_TDTV_PUBLIC_BUILD === 'true' ? 'tdtv' : undefined)
  );
  const isPublicTdtvSite = portalTarget === 'tdtv';
  if (!appRouter) {
    const routes = [{ path: '*', element: <AppLayout /> }];
    appRouter = selectsBrowserRouter(portalTarget, window.location.pathname)
      ? createBrowserRouter(routes) : createHashRouter(routes);
  }

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    const handleError = (event: Event) => {
      if (event instanceof CustomEvent && typeof event.detail === 'string') setCameraPresenceError(event.detail);
    };
    window.addEventListener('tdiab:camera-presence-error', handleError);
    return () => window.removeEventListener('tdiab:camera-presence-error', handleError);
  }, []);

  useEffect(() => {
    return startTdtvBroadcastDirectorySync();
  }, []);

  useEffect(() => {
    if (portalTarget !== 'directors' && portalTarget !== 'venue') return;
    return startTournamentSync();
  }, [portalTarget]);

  useEffect(() => {
    if (isPublicTdtvSite) return;
    let active = true;
    void initializeAuth()
      .then(async () => {
        if (active && getCurrentUser().id !== 'guest-user') {
          await refreshOwnedTdtvBroadcasts().catch((error: unknown) => {
            console.error('Unable to load director TDTV publications.', error);
          });
        }
      })
      .catch((error: unknown) => {
        console.error('Unable to initialize authentication.', error);
      })
      .finally(() => {
        if (active) setAuthVersion((value) => value + 1);
      });

    const unsubscribe = subscribeToAuthChanges((user) => {
      stopTournamentCameraPresenceForOtherUser(user.id);
      if (user.id === 'guest-user') setCameraPresenceError('');
      clearOwnedTdtvBroadcasts();
      hydrate();
      if (portalTarget === 'directors' || portalTarget === 'venue') window.setTimeout(scheduleTournamentSync, 0);
      if (user.id !== 'guest-user') {
        void refreshOwnedTdtvBroadcasts().catch((error: unknown) => {
          console.error('Unable to load director TDTV publications.', error);
        }).finally(() => {
          if (active) setAuthVersion((value) => value + 1);
        });
      } else {
        setAuthVersion((value) => value + 1);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [hydrate, isPublicTdtvSite, portalTarget]);

  return (
    <>
      {cameraPresenceError && <div className="runtime-banner" role="alert">{cameraPresenceError}</div>}
      <RouterProvider router={appRouter} />
    </>
  );
}

export function AppLayout() {
  const location = useLocation();
  const portalTarget = resolvePortalTarget(
    window.location.hostname,
    import.meta.env.VITE_PORTAL_TARGET ??
      (import.meta.env.VITE_TDTV_PUBLIC_BUILD === 'true' ? 'tdtv' : undefined)
  );
  const isPublicTdtvSite = portalTarget === 'tdtv';
  const isPlayerPortal = portalTarget === 'players';
  const isAdminPortal = portalTarget === 'admin';
  const isVenuePortal = portalTarget === 'venue';
  const isStandaloneDocument = location.pathname === '/terms-of-service' ||
    location.pathname === '/privacy-policy';
  const isCameraLink = !isPublicTdtvSite && !isAdminPortal &&
    Boolean(matchPath('/camera-link/:pairCode', location.pathname));
  const isParticipantStatus = location.pathname === '/participant-status';
  const isParticipation = !isAdminPortal && !isVenuePortal && portalTarget !== 'directors' &&
    /^\/(?:join|venue|director)\/[^/]+$|^\/my-tournaments$/.test(location.pathname) &&
    location.pathname !== '/venue/advertising';
  const isViewerOnly = isPublicTdtvSite ||
    isParticipation ||
    isPlayerPortal ||
    isParticipantStatus ||
    isStandaloneDocument ||
    location.pathname.startsWith('/tdtv') ||
    location.pathname.startsWith('/tv-guide') ||
    location.pathname.startsWith('/camera-link');
  const runtimeStatus = getRuntimeStatus();
  const touchClickGuard = useTouchClickGuard();
  const currentUser = getCurrentUser();

  return (
    <div className="app-shell" {...touchClickGuard}>
      {!runtimeStatus.isReady && (
        <div className="runtime-banner" role="status" aria-live="polite">
          {runtimeStatus.message}
        </div>
      )}
      {(portalTarget === 'directors' || portalTarget === 'venue') && <TournamentSyncStatus />}
      {!isPublicTdtvSite && !isPlayerPortal && !isCameraLink && !isParticipantStatus && !isStandaloneDocument && currentUser.requiresPasswordReset ? (
        <RequiredPasswordReset />
      ) : (
        <>
          {!isViewerOnly && !isAdminPortal && <Navigation />}
          <main className={`main-content ${isViewerOnly ? 'main-content--viewer' : ''}`}>
            {isPlayerPortal ? (
              <Routes>
                <Route path="/login" element={<ViewerLogin />} />
                <Route path="/viewer-login" element={<ViewerLogin />} />
                <Route path="/event/:eventId" element={<PublicEventPage />} />
                <Route path="/account" element={<PlayerAccountPage />} />
                <Route path="/tdtv" element={<TdtvViewer />} />
                <Route path="/tdtv/channel/:channelId" element={<TdtvViewer />} />
                <Route path="/" element={<PlayerAccountPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            ) : isPublicTdtvSite ? (
              <Routes>
                <Route path="/viewer-login" element={<ViewerLogin />} />
                <Route path="/event/:eventId" element={<PublicEventPage />} />
                <Route path="/join/:code" element={<JoinTournament />} />
                <Route path="/venue/:slug" element={<TournamentDirectory kind="venue" />} />
                <Route path="/director/:slug" element={<TournamentDirectory kind="director" />} />
                <Route path="/my-tournaments" element={<MyTournaments />} />
                <Route path="/" element={<TdtvViewer />} />
                <Route path="/channel/:channelId" element={<TdtvViewer />} />
                <Route path="/tv-guide" element={<TdtvViewer />} />
                <Route path="/tv-guide/channel/:channelId" element={<TdtvViewer />} />
                <Route path="/tdtv" element={<TdtvViewer />} />
                <Route path="/tdtv/channel/:channelId" element={<TdtvViewer />} />
                <Route path="*" element={<TdtvViewer />} />
              </Routes>
            ) : isAdminPortal ? (
              <Routes>
                <Route path="/login" element={<Login portalTarget="admin" />} />
                <Route element={<PortalRouteGuard portal="admin" />}>
                  <Route path="/" element={<Navigate to="/admin" replace />} />
                  <Route path="/admin/*" element={<AdminConsole />} />
                </Route>
                <Route path="*" element={<Navigate to="/admin" replace />} />
              </Routes>
            ) : isVenuePortal ? (
              <Routes>
                <Route path="/participant-status" element={<ParticipantStatus />} />
                <Route path="/login" element={<Login portalTarget="venue" />} />
                <Route path="/password-reset" element={<RequiredPasswordReset />} />
                <Route path="/terms-of-service" element={<TermsOfService />} />
                <Route path="/privacy-policy" element={<PrivacyPolicy />} />
                <Route element={<PortalRouteGuard portal="venue" />}>
                  <Route path="/" element={<VenueDashboard />} />
                  <Route path="/venue/profile" element={<VenueProfile />} />
                  <Route path="/venue/advertising" element={<VenueAdvertising />} />
                  <Route path="/venue/events" element={<VenueEvents />} />
                  <Route path="/account" element={<AccountPage />} />
                  <Route path="/tournaments" element={<Tournaments />} />
                  <Route path="/tournament/new" element={<TournamentSetup />} />
                  <Route path="/match/new" element={<StandaloneMatchSetup />} />
                  <Route path="/match/:id/edit" element={<StandaloneMatchSetup />} />
                  <Route path="/match/:id" element={<LegacyMatchRedirect />} />
                  <Route path="/tournament/:id" element={<Tournament />} />
                  <Route path="/tournament/:id/workspace" element={<Workspace />} />
                  <Route path="/broadcast/:id" element={<BroadcastView />} />
                  <Route path="/tv-guide" element={<TdtvViewer />} />
                  <Route path="/tv-guide/channel/:channelId" element={<TdtvViewer />} />
                  <Route path="/tdtv" element={<TdtvViewer />} />
                  <Route path="/tdtv/channel/:channelId" element={<TdtvViewer />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Routes>
            ) : portalTarget === 'directors' ? (
              <Routes>
                <Route path="/participant-status" element={<ParticipantStatus />} />
                <Route path="/login" element={<Login portalTarget="directors" />} />
                <Route path="/viewer-login" element={<ViewerLogin />} />
                <Route path="/camera-link/:pairCode" element={<CameraSender />} />
                <Route path="/password-reset" element={<RequiredPasswordReset />} />
                <Route path="/terms-of-service" element={<TermsOfService />} />
                <Route path="/privacy-policy" element={<PrivacyPolicy />} />
                <Route element={<PortalRouteGuard portal="directors" />}>
                  <Route path="/" element={<Dashboard />} />
                  <Route path="/account" element={<AccountPage />} />
                  <Route path="/venue/advertising" element={<VenueAdvertising />} />
                  <Route path="/tournaments" element={<Tournaments />} />
                  <Route path="/toc" element={<Toc />} />
                  <Route path="/tournament/new" element={<TournamentSetup />} />
                  <Route path="/match/new" element={<StandaloneMatchSetup />} />
                  <Route path="/match/:id/edit" element={<StandaloneMatchSetup />} />
                  <Route path="/match/:id" element={<LegacyMatchRedirect />} />
                  <Route path="/tournament/:id" element={<Tournament />} />
                  <Route path="/tournament/:id/workspace" element={<Workspace />} />
                  <Route path="/broadcast/:id" element={<BroadcastView />} />
                  <Route path="/tv-guide" element={<TdtvViewer />} />
                  <Route path="/tv-guide/channel/:channelId" element={<TdtvViewer />} />
                  <Route path="/tdtv" element={<TdtvViewer />} />
                  <Route path="/tdtv/channel/:channelId" element={<TdtvViewer />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Routes>
            ) : (
              <Routes>
                <Route path="/participant-status" element={<ParticipantStatus />} />
                <Route path="/login" element={<Login />} />
                <Route path="/viewer-login" element={<ViewerLogin />} />
                <Route path="/" element={<Dashboard />} />
                <Route path="/join/:code" element={<JoinTournament />} />
                <Route path="/venue/:slug" element={<TournamentDirectory kind="venue" />} />
                <Route path="/director/:slug" element={<TournamentDirectory kind="director" />} />
                <Route path="/my-tournaments" element={<MyTournaments />} />
                <Route path="/privacy-policy" element={<PrivacyPolicy />} />
                <Route path="/terms-of-service" element={<TermsOfService />} />
                <Route path="/account" element={<AccountPage />} />
                <Route path="/venue/advertising" element={<VenueAdvertising />} />
                <Route element={<PortalRouteGuard portal="admin" />}>
                  <Route path="/admin/*" element={<AdminConsole />} />
                </Route>
                <Route path="/tournaments" element={<Tournaments />} />
                <Route path="/toc" element={<Toc />} />
                <Route path="/tournament/new" element={<TournamentSetup />} />
                <Route path="/match/new" element={<StandaloneMatchSetup />} />
                <Route path="/match/:id/edit" element={<StandaloneMatchSetup />} />
                <Route path="/match/:id" element={<LegacyMatchRedirect />} />
                <Route path="/tournament/:id" element={<Tournament />} />
                <Route path="/tournament/:id/workspace" element={<Workspace />} />
                <Route path="/broadcast/:id" element={<BroadcastView />} />
                <Route path="/camera-link/:pairCode" element={<CameraSender />} />
                <Route path="/tv-guide" element={<TdtvViewer />} />
                <Route path="/tv-guide/channel/:channelId" element={<TdtvViewer />} />
                <Route path="/tdtv" element={<TdtvViewer />} />
                <Route path="/tdtv/channel/:channelId" element={<TdtvViewer />} />
              </Routes>
            )}
          </main>
        </>
      )}
    </div>
  );
}

export default App;
