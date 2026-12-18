import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  canAccessDirectorPortal,
  getAuthenticatedAppUser,
  hasTrustedPlatformAdminSession,
  isAuthorizedPlatformAdminEmail,
  subscribeToAuthChanges,
  type AppUser
} from '@/lib/auth';

type ProtectedPortal = 'directors' | 'admin';
type GuardState =
  | { status: 'checking' | 'allowed' }
  | { status: 'denied'; message?: string };

function isAllowed(user: AppUser | null, portal: ProtectedPortal): boolean {
  if (portal === 'directors') return canAccessDirectorPortal(user);
  if (!user || user.status !== 'ACTIVE') return false;
  if (portal === 'admin') {
    return user.role === 'PLATFORM_ADMIN' &&
      user.verified &&
      isAuthorizedPlatformAdminEmail(user.email);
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
            ? 'Your account is signed in, but it does not have access to this portal. Contact an administrator to verify your account role and status.'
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
          console.error('Unable to verify trusted administrator metadata.', error);
          if (active && currentRequest === request) {
            setState({ status: 'denied', message: 'Unable to verify your account. Please try again.' });
          }
        }
        return;
      }
      setState({ status: 'allowed' });
    };

    const initialRequest = ++request;
    void getAuthenticatedAppUser()
      .then((user) => accept(user, initialRequest))
      .catch((error: unknown) => {
        console.error(`Unable to verify ${portal} portal access.`, error);
        if (active && initialRequest === request) {
          setState({ status: 'denied', message: 'Unable to verify your account. Please try again.' });
        }
      });

    const unsubscribe = subscribeToAuthChanges((user) => {
      void accept(user, ++request);
    });
    return () => {
      active = false;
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
