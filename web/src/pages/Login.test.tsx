import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it, vi } from 'vitest';
import Login from './Login';

vi.mock('@/lib/supabase', () => ({ isSupabaseConfigured: true }));
vi.mock('@/lib/auth', () => ({
  canAccessDirectorPortal: vi.fn(),
  getCurrentUser: () => ({ id: 'existing-user' }),
  isAuthorizedPlatformAdminEmail: vi.fn(),
  hasTrustedPlatformAdminSession: vi.fn(),
  signInWithEmail: vi.fn(),
  signOutCurrentUser: vi.fn(),
  signUpWithEmail: vi.fn()
}));

describe('portal sign-in', () => {
  it('explains why a protected route returned the user to login', () => {
    const markup = renderToStaticMarkup(
      <StaticRouter location={{
        pathname: '/login',
        state: { portalError: 'Your account does not have access to this portal.' }
      }}>
        <Login portalTarget="directors" />
      </StaticRouter>
    );

    expect(markup).toContain('Your account does not have access to this portal.');
    expect(markup).toContain('login-notice--error');
    expect(markup).toContain('Sign Out');
  });
});
