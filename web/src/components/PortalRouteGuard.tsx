import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  canAccessDirectorPortal,
  getAuthenticatedAppUser,
  getDirectorPortalUser,
  getVenuePortalUser,
  hasTrustedPlatformAdminSession,
  subscribeToAuthChanges,
  type AppUser
} from '@/lib/auth';

type ProtectedPortal = 'directors' | 'admin' | 'venue';
type GuardState =
  | { status: 'checking' | 'allowed' }
  | { status: 'denied'; message?: string };

function isAllowed(user: AppUser | null, portal: ProtectedPortal): boolean {
  if (portal === 'directors') return canAccessDirectorPortal(user);
  if (!user || user.status !== 'ACTIVE') return false;
  if (portal === 'admin') {
    return user.role === 'PLATFORM_ADMIN' &&
      user.verified;
  }
  if (portal === 'venue') {
    return (user.role === 'VENUE_ADMIN' && user.tier === 'VENUE') ||
      (user.role === 'PLATFORM_ADMIN' && user.verified);
  }
  return false;
}

export default function PortalRouteGuard({ portal }: { portal: ProtectedPortal }) {
  const [state, setState] = useState<GuardState>({ status: 'checking' });
  const location = useLocation();

  useEffect(() => {
    let active = true;
    let request = 0;
    const accept = async (user: AppUser | null, currentRequest: number) => {
      if (!active || currentRequest !== request) return;
      if (!user || !isAllowed(user, portal)) {
        setState({
          status: 'denied',
          message: user && user.id !== 'guest-user'
            ? 'Your account is signed in, but it does not have access to this portal. Check your account status or contact support.'
            : undefined
        });
        return;
      }
      if (portal === 'admin') {
        try {
          const trustedAdminSession = await hasTrustedPlatformAdminSession();
          if (active && currentRequest === request) {
            setState(trustedAdminSession
              ? { status: 'allowed' }
              : { status: 'denied', message: 'Your account is not authorized to access this portal.' });
          }
        } catch (error) {
          console.error('Unable to verify administrator authorization.', error);
          if (active && currentRequest === request) {
            setState({ status: 'denied', message: 'Unable to verify your account. Please try again.' });
          }
        }
        return;
      }
      setState({ status: 'allowed' });
    };

    const verify = (currentRequest: number) => {
      void (portal === 'directors'
        ? getDirectorPortalUser()
        : portal === 'venue' ? getVenuePortalUser() : getAuthenticatedAppUser())
        .then((user) => accept(user, currentRequest))
        .catch((error: unknown) => {
        console.error(`Unable to verify ${portal} portal access.`, error);
        if (active && currentRequest === request) {
          setState({ status: 'denied', message: 'Unable to verify your account. Please try again.' });
        }
      });
    };

    verify(++request);
    const verifyAfterReconnect = () => verify(++request);
    window.addEventListener('online', verifyAfterReconnect);
    const unsubscribe = subscribeToAuthChanges(() => {
      const currentRequest = ++request;
      window.setTimeout(() => verify(currentRequest), 0);
    });
    return () => {
      active = false;
      window.removeEventListener('online', verifyAfterReconnect);
      unsubscribe();
    };
  }, [portal]);

  if (state.status === 'checking') {
    return <div className="portal-access-status" role="status">Verifying account…</div>;
  }
  if (state.status === 'denied') {
    return <Navigate to="/login" replace state={{ from: location, portalError: state.message }} />;
  }
  return <Outlet />;
}
