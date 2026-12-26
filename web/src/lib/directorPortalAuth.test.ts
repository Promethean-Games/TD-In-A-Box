import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const supabaseMock = vi.hoisted(() => ({
  rpc: vi.fn(),
  auth: {
    getUser: vi.fn(),
    getSession: vi.fn(),
    refreshSession: vi.fn(),
    signInWithPassword: vi.fn()
  }
}));

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: supabaseMock
}));

import { canAccessDirectorPortal, canAccessTournament, getDirectorPortalUser, hasPermission, registerExistingDirector } from './auth';

function account(role: string, status = 'ACTIVE') {
  return {
    id: 'director-account',
    email: 'director@example.com',
    user_metadata: {},
    app_metadata: { role, status, tier: 'BASIC', verified: false }
  };
}

describe('director portal session provisioning', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    vi.resetAllMocks();
    supabaseMock.rpc.mockResolvedValue({ error: null });
    supabaseMock.auth.getSession.mockResolvedValue({
      data: { session: { user: account('TD') } },
      error: null
    });
    supabaseMock.auth.refreshSession.mockResolvedValue({ error: null });
  });

  it('does not automatically register an existing viewer as a director', async () => {
    supabaseMock.auth.getUser
      .mockResolvedValueOnce({ data: { user: account('USER') }, error: null });

    const user = await getDirectorPortalUser();

    expect(supabaseMock.rpc).not.toHaveBeenCalled();
    expect(canAccessDirectorPortal(user)).toBe(false);
  });

  it('registers an existing USER without changing role and activates only the explicit access grant', async () => {
    const registered = { ...account('USER'), app_metadata: { ...account('USER').app_metadata, director_access: true } };
    supabaseMock.auth.signInWithPassword.mockResolvedValue({ data: { user: account('USER') }, error: null });
    supabaseMock.auth.getUser.mockResolvedValue({ data: { user: registered }, error: null });
    const user = await registerExistingDirector('director@example.com', 'password', 'Director.Name');
    expect(supabaseMock.rpc).toHaveBeenCalledWith('register_existing_director', { p_username: 'director.name' });
    expect(supabaseMock.auth.refreshSession).toHaveBeenCalledOnce();
    expect(user.role).toBe('USER');
    expect(canAccessDirectorPortal(user)).toBe(true);
    expect(canAccessTournament(user, user.id)).toBe(true);
    expect(hasPermission(user, 'tournament.create')).toBe(true);
    expect(hasPermission(user, 'admin.users.manage')).toBe(false);
    expect(canAccessDirectorPortal(await getDirectorPortalUser())).toBe(true);
  });

  it('repairs existing director profiles without re-onboarding them', async () => {
    supabaseMock.auth.getUser.mockResolvedValue({ data: { user: account('TD') }, error: null });

    expect(canAccessDirectorPortal(await getDirectorPortalUser())).toBe(true);
    expect(supabaseMock.rpc).toHaveBeenCalledWith('provision_director', { p_onboarding: false });
  });

  it('does not provision guests, suspended accounts, or venue administrators', async () => {
    supabaseMock.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    expect(canAccessDirectorPortal(await getDirectorPortalUser())).toBe(false);
    supabaseMock.auth.getUser.mockResolvedValueOnce({ data: { user: account('USER', 'SUSPENDED') }, error: null });
    expect(canAccessDirectorPortal(await getDirectorPortalUser())).toBe(false);
    supabaseMock.auth.getUser.mockResolvedValueOnce({ data: { user: account('VENUE_ADMIN') }, error: null });
    expect(canAccessDirectorPortal(await getDirectorPortalUser())).toBe(true);
    expect(supabaseMock.rpc).not.toHaveBeenCalled();
  });

  it('surfaces provisioning errors instead of granting portal access', async () => {
    supabaseMock.auth.getUser.mockResolvedValue({ data: { user: account('TD') }, error: null });
    supabaseMock.rpc.mockResolvedValue({ error: { message: 'This account is not active' } });

    await expect(getDirectorPortalUser()).rejects.toThrow('This account is not active');
  });

  it('requires a current server assignment for administrators, regardless of email', async () => {
    const admin = { ...account('PLATFORM_ADMIN'), email: 'admin@staging.example.invalid',
      app_metadata: { ...account('PLATFORM_ADMIN').app_metadata, verified: true } };
    supabaseMock.auth.getUser.mockResolvedValue({ data: { user: admin }, error: null });
    supabaseMock.rpc.mockResolvedValue({ data: false, error: null });
    expect(await getDirectorPortalUser()).toBeNull();
    supabaseMock.rpc.mockResolvedValue({ data: true, error: null });
    expect((await getDirectorPortalUser())?.id).toBe(admin.id);
    expect(supabaseMock.rpc).toHaveBeenCalledWith('is_platform_admin_user');
  });

  it('refreshes a session with stale role metadata after provisioning', async () => {
    supabaseMock.auth.getUser
      .mockResolvedValueOnce({ data: { user: account('TD') }, error: null })
      .mockResolvedValueOnce({ data: { user: account('TD') }, error: null });
    supabaseMock.auth.getSession.mockResolvedValue({
      data: { session: { user: account('USER') } },
      error: null
    });

    await getDirectorPortalUser();
    expect(supabaseMock.auth.refreshSession).toHaveBeenCalledOnce();
  });

  it('only reopens offline for a director verified on this browser', async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key)
    };
    vi.stubGlobal('window', { localStorage: storage });
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('navigator', { onLine: true });
    supabaseMock.auth.getUser.mockResolvedValue({ data: { user: account('TD') }, error: null });
    const verified = await getDirectorPortalUser();
    expect(verified?.id).toBe('director-account');

    vi.stubGlobal('navigator', { onLine: false });
    supabaseMock.auth.getUser.mockClear();
    expect((await getDirectorPortalUser())?.id).toBe('director-account');
    expect(supabaseMock.auth.getUser).not.toHaveBeenCalled();
    storage.setItem('tdiab_verified_offline_director', 'different-account');
    expect(await getDirectorPortalUser()).toBeNull();
  });
});
