import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), updateUser: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: mocks.rpc, auth: { updateUser: mocks.updateUser } } }));
import { clearPlayerWatchHistory, getPlayerTournamentHistory, getPlayerWatchHistory, requestPlayerEmailChange } from './playerDashboard';

describe('player dashboard services', () => {
  beforeEach(() => { mocks.rpc.mockReset(); mocks.updateUser.mockReset(); });

  it('loads the signed-in user histories and surfaces server errors', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'not authorized' } });
    await expect(getPlayerWatchHistory()).resolves.toEqual([]);
    await expect(getPlayerTournamentHistory()).resolves.toEqual([]);
    await expect(clearPlayerWatchHistory()).rejects.toThrow('not authorized');
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      'get_my_player_watch_history', 'get_my_player_tournament_history', 'clear_my_player_watch_history'
    ]);
  });

  it('requests a verified email change and rejects invalid responses', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://players.watchtdtv.com' } });
    mocks.updateUser.mockResolvedValueOnce({ data: { user: { id: 'one' } }, error: null })
      .mockResolvedValueOnce({ data: { user: null }, error: null });
    await expect(requestPlayerEmailChange(' next@example.com ')).resolves.toBeUndefined();
    expect(mocks.updateUser).toHaveBeenCalledWith(
      { email: 'next@example.com' }, { emailRedirectTo: 'https://players.watchtdtv.com/#/account' }
    );
    await expect(requestPlayerEmailChange('next@example.com')).rejects.toThrow('did not return');
    vi.unstubAllGlobals();
  });
});
