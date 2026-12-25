import { beforeEach, describe, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({
  auth: { getUser: vi.fn() },
  rpc: vi.fn()
}));
vi.mock('@/lib/supabase', () => ({ isSupabaseConfigured: true, supabase: client }));

import { hasTrustedPlatformAdminSession } from './auth';

describe('platform administrator server authorization', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    client.auth.getUser.mockResolvedValue({ data: { user: { id: 'synthetic-admin' } }, error: null });
  });

  it('uses the database authorization decision rather than email or metadata', async () => {
    client.rpc.mockResolvedValue({ data: true, error: null });
    expect(await hasTrustedPlatformAdminSession()).toBe(true);
    expect(client.rpc).toHaveBeenCalledWith('is_platform_admin_user');
    client.rpc.mockResolvedValue({ data: false, error: null });
    expect(await hasTrustedPlatformAdminSession()).toBe(false);
  });

  it('fails closed when the user is absent or the database cannot authorize', async () => {
    client.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect(await hasTrustedPlatformAdminSession()).toBe(false);
    expect(client.rpc).not.toHaveBeenCalled();
    client.auth.getUser.mockResolvedValue({ data: { user: { id: 'synthetic-admin' } }, error: null });
    client.rpc.mockResolvedValue({ data: null, error: { message: 'unavailable' } });
    await expect(hasTrustedPlatformAdminSession()).rejects.toThrow('Unable to verify platform administrator access');
  });
});
