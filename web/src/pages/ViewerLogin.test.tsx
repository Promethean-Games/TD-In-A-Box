import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it, vi } from 'vitest';
import ViewerLogin from './ViewerLogin';

vi.mock('@/lib/supabase', () => ({ isSupabaseConfigured: true }));
vi.mock('@/lib/auth', () => ({ signInWithEmail: vi.fn(), signOutCurrentUser: vi.fn() }));
vi.mock('@/lib/viewerAuth', () => ({ registerViewer: vi.fn() }));

describe('viewer sign-in', () => {
  it('shows separate viewer registration fields and identifies the visible name', () => {
    const markup = renderToStaticMarkup(
      <StaticRouter location="/viewer-login?mode=register"><ViewerLogin /></StaticRouter>
    );
    expect(markup).toContain('First name (visible)');
    expect(markup).toContain('Last name');
    expect(markup).toContain('Location (optional)');
    expect(markup).toContain('Email');
    expect(markup).toContain('Password');
    expect(markup).not.toContain('TD username');
    expect(markup).toContain('Viewer comments show only your first name');
  });

  it('allows TD accounts to use the viewer sign-in', () => {
    const markup = renderToStaticMarkup(<StaticRouter location="/viewer-login"><ViewerLogin /></StaticRouter>);
    expect(markup).toContain('TD accounts can also sign in');
    expect(markup).toContain('Create a viewer profile');
  });
});
