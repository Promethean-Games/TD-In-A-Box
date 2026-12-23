import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/supabase')>(),
  isSupabaseConfigured: false
}));

import { getTournamentCityState, normalizeTournament, TournamentDatabase } from './tournament';

afterEach(() => { vi.unstubAllGlobals(); });

describe('tournament public details', () => {
  it('creates and restores the selected game and location without changing the bracket format', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value)
    };
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('window', { localStorage: storage });

    const tournament = new TournamentDatabase('test-tournaments').create('Test', 'DOUBLE_ELIMINATION', {
      gameFormat: '9 Ball',
      city: '  Austin ',
      state: ' Texas  '
    });
    const restored = new TournamentDatabase('test-tournaments').getById(tournament.id);
    expect(restored).toMatchObject({
      format: 'DOUBLE_ELIMINATION',
      gameFormat: '9 Ball',
      city: 'Austin',
      state: 'Texas'
    });
    expect(getTournamentCityState(restored!)).toBe('Austin, Texas');
  });

  it('handles legacy and partial locations without inventing a game format', () => {
    const legacy = normalizeTournament({ id: 'legacy', name: 'Legacy', format: 'SINGLE_ELIMINATION' });
    expect(legacy?.gameFormat).toBeUndefined();
    expect(getTournamentCityState({ city: ' Austin ', state: undefined })).toBe('Austin');
    expect(getTournamentCityState({ city: undefined, state: ' TX ' })).toBe('TX');
    expect(getTournamentCityState({})).toBe('');
  });
});
