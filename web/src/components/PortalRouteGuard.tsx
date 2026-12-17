import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  getAuthenticatedAppUser,
  hasTrustedPlatformAdminSession,
  isAuthorizedPlatformAdminEmail,
  subscribeToAuthChanges,
  type AppUser
} from '@/lib/auth';

type ProtectedPortal = 'directors' | 'admin';
type GuardState = 'checking' | 'allowed' | 'denied';

function isAllowed(user: AppUser | null, portal: ProtectedPortal): boolean {
  if (!user || user.status !== 'ACTIVE') return false;
  if (portal === 'admin') {
    return user.role === 'PLATFORM_ADMIN' &&
      user.verified &&
      isAuthorizedPlatformAdminEmail(user.email);
  }
  return user.role === 'TD' || user.role === 'VENUE_ADMIN' ||
    (user.role === 'PLATFORM_ADMIN' && isAuthorizedPlatformAdminEmail(user.email));
}

export default function PortalRouteGuard({ portal }: { portal: ProtectedPortal }) {
  const [state, setState] = useState<GuardState>('checking');
  const location = useLocation();

  useEffect(() => {
    let active = true;
    const accept = async (user: AppUser | null) => {
      if (!user || !isAllowed(user, portal)) {
        if (active) setState('denied');
        return;
      }
      if (portal === 'admin') {
        try {
          const trustedAdminSession = await hasTrustedPlatformAdminSession();
          if (active) setState(trustedAdminSession ? 'allowed' : 'denied');
        } catch (error) {
          console.error('Unable to verify trusted administrator metadata.', error);
          if (active) setState('denied');
        }
        return;
      }
      if (active) setState('allowed');
    };

    void getAuthenticatedAppUser()
      .then((user) => accept(user))
      .catch((error: unknown) => {
        console.error(`Unable to verify ${portal} portal access.`, error);
        void accept(null);
      });

    const unsubscribe = subscribeToAuthChanges((user) => {
      void accept(user);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [portal]);

  if (state === 'checking') {
    return <div className="portal-access-status" role="status">Verifying account…</div>;
  }
  if (state === 'denied') {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  return <Outlet />;
}
