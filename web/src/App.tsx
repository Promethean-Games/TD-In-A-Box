import { HashRouter as Router, Routes, Route, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useTournamentStore } from '@/store/tournamentStore';
import { getCurrentUser, initializeAuth, subscribeToAuthChanges } from '@/lib/auth';
import { getRuntimeStatus } from '@/lib/runtime';
import { useTouchClickGuard } from '@/lib/touchClickGuard';
import Navigation from '@/components/Navigation';
import RequiredPasswordReset from '@/pages/RequiredPasswordReset';

// Pages
import Dashboard from '@/pages/Dashboard';
import Tournament from '@/pages/Tournament';
import TournamentSetup from '@/pages/TournamentSetup';
import Tournaments from '@/pages/Tournaments';
import Workspace from '@/pages/Workspace';
import BroadcastView from '@/pages/BroadcastView';
import CameraSender from '@/pages/CameraSender';
import TdtvViewer from '@/pages/TdtvViewer';
import Login from '@/pages/Login';
import PrivacyPolicy from '@/pages/PrivacyPolicy';
import TermsOfService from '@/pages/TermsOfService';
import AdminConsole from '@/pages/AdminConsole';
import AccountPage from '@/pages/AccountPage';
import { isStandaloneTdtvSite } from '@/lib/tdtvDomain';

import './App.css';

function App() {
  const { hydrate } = useTournamentStore();
  const [, setAuthVersion] = useState(0);
  const isPublicTdtvSite = isStandaloneTdtvSite(
    window.location.hostname,
    import.meta.env.VITE_TDTV_PUBLIC_BUILD === 'true'
  );

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (isPublicTdtvSite) return;
    void initializeAuth().finally(() => {
      setAuthVersion((value) => value + 1);
    });

    return subscribeToAuthChanges(() => {
      setAuthVersion((value) => value + 1);
    });
  }, [isPublicTdtvSite]);

  return (
    <Router>
      <AppLayout />
    </Router>
  );
}

function AppLayout() {
  const location = useLocation();
  const isPublicTdtvSite = isStandaloneTdtvSite(
    window.location.hostname,
    import.meta.env.VITE_TDTV_PUBLIC_BUILD === 'true'
  );
  const isViewerOnly = isPublicTdtvSite ||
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
      {!isPublicTdtvSite && currentUser.requiresPasswordReset ? (
        <RequiredPasswordReset />
      ) : (
        <>
          {!isViewerOnly && <Navigation />}
          <main className={`main-content ${isViewerOnly ? 'main-content--viewer' : ''}`}>
            {isPublicTdtvSite ? (
              <Routes>
                <Route path="/" element={<TdtvViewer />} />
                <Route path="/channel/:channelId" element={<TdtvViewer />} />
                <Route path="/tv-guide" element={<TdtvViewer />} />
                <Route path="/tv-guide/channel/:channelId" element={<TdtvViewer />} />
                <Route path="/tdtv" element={<TdtvViewer />} />
                <Route path="/tdtv/channel/:channelId" element={<TdtvViewer />} />
                <Route path="*" element={<TdtvViewer />} />
              </Routes>
            ) : (
              <Routes>
                <Route path="/login" element={<Login />} />
                <Route path="/" element={<Dashboard />} />
                <Route path="/privacy-policy" element={<PrivacyPolicy />} />
                <Route path="/terms-of-service" element={<TermsOfService />} />
                <Route path="/account" element={<AccountPage />} />
                <Route path="/admin" element={<AdminConsole />} />
                <Route path="/tournaments" element={<Tournaments />} />
                <Route path="/tournament/new" element={<TournamentSetup />} />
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
