import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerViewer } from './viewerAuth';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), signIn: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: { functions: { invoke: mocks.invoke } }
}));
vi.mock('@/lib/auth', () => ({ signInWithEmail: mocks.signIn }));

const details = {
  firstName: 'Alice', lastName: 'Private', location: '', email: 'alice@example.invalid', password: 'a-password'
};

describe('viewer registration', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('signs the new viewer in immediately after registration', async () => {
    mocks.invoke.mockResolvedValue({ error: null });
    mocks.signIn.mockResolvedValue({});
    await registerViewer(details);
    expect(mocks.invoke).toHaveBeenCalledWith('viewer-signup', { body: details });
    expect(mocks.signIn).toHaveBeenCalledWith(details.email, details.password);
  });

  it('explains when registration succeeded but sign-in failed', async () => {
    mocks.invoke.mockResolvedValue({ error: null });
    mocks.signIn.mockRejectedValue(new Error('Network failed'));
    await expect(registerViewer(details)).rejects.toThrow('profile was created');
  });

  it('does not attempt sign-in when registration fails', async () => {
    mocks.invoke.mockResolvedValue({ error: new Error('network error') });
    await expect(registerViewer(details)).rejects.toThrow('Unable to create');
    expect(mocks.signIn).not.toHaveBeenCalled();
  });
});
