import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ isSupabaseConfigured: false, supabase: null }));

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  failWrites = false;

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.values.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('Storage quota exceeded.');
    this.values.set(key, String(value));
  }
}

const storage = new MemoryStorage();
let tournamentModule: typeof import('../lib/tournament');
let storeModule: typeof import('./tournamentStore');
let storageEventHandler: ((event: { key: string | null }) => void) | undefined;

beforeAll(async () => {
  vi.stubGlobal('window', {
    localStorage: storage,
    addEventListener: (_type: string, listener: (event: { key: string | null }) => void) => {
      storageEventHandler = listener;
    }
  });
  vi.stubGlobal('localStorage', storage);
  tournamentModule = await import('../lib/tournament');
  storeModule = await import('./tournamentStore');
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe('tournament participant tier capacity', () => {
  it('persists a selected late entrant without regenerating the bracket', () => {
    const tournament = tournamentModule.db.create('Late entry persistence', 'SINGLE_ELIMINATION', { payoutPositions: 1 });
    const store = storeModule.useTournamentStore.getState();
    expect(store.addPlayer(tournament.id, 'Late test A')).toBe(true);
    expect(store.addPlayer(tournament.id, 'Late test B')).toBe(true);
    expect(store.addPlayer(tournament.id, 'Late test C')).toBe(true);
    store.generateBracket(tournament.id);
    const generated = tournamentModule.db.getById(tournament.id)!;
    const bye = tournamentModule.TournamentEngine.eligibleLateEntryByes(generated)[0];
    expect(bye).toBeDefined();
    expect(store.addPlayer(tournament.id, 'Late test D', bye.id)).toBe(true);
    const saved = tournamentModule.db.getById(tournament.id)!;
    expect(saved.matches.map((match) => match.id)).toEqual(generated.matches.map((match) => match.id));
    expect(saved.matches.find((match) => match.id === bye.id)?.entrants).toHaveLength(2);
    expect(saved.players).toHaveLength(4);
    expect(store.addPlayer(tournament.id, 'Late test E', bye.id)).toBe(false);
    expect(tournamentModule.db.getById(tournament.id)?.players).toHaveLength(4);
  });

  it('enforces tier limits when BYEs are still available', () => {
    storage.setItem('tdiab_current_user', JSON.stringify({
      id: 'late-capacity-test', name: 'Capacity Test', email: 'capacity@example.test',
      role: 'USER', tier: 'PRO_PLUS', status: 'ACTIVE', verified: false, venueIds: [], permissions: []
    }));
    let tournament = tournamentModule.db.create('Late capacity', 'SINGLE_ELIMINATION', { payoutPositions: 1 });
    for (let index = 0; index < 47; index += 1) {
      tournament = tournamentModule.TournamentEngine.addPlayer(tournament, `Capacity player ${index}`);
    }
    tournament = tournamentModule.TournamentEngine.generateBracket(tournament);
    const store = storeModule.useTournamentStore.getState();
    const firstBye = tournamentModule.TournamentEngine.eligibleLateEntryByes(tournament)[0];
    expect(store.addPlayer(tournament.id, 'Last permitted', firstBye.id)).toBe(true);
    tournament = tournamentModule.db.getById(tournament.id)!;
    const nextBye = tournamentModule.TournamentEngine.eligibleLateEntryByes(tournament)[0];
    expect(nextBye).toBeDefined();
    expect(store.addPlayer(tournament.id, 'Over the limit', nextBye.id)).toBe(false);
    expect(storeModule.useTournamentStore.getState().error).toContain('player limit reached');
    expect(tournamentModule.db.getById(tournament.id)?.players).toHaveLength(48);
  });

  it('rejects duplicate names and preserves failed submissions', () => {
    const tournament = tournamentModule.db.create('Name test', 'SINGLE_ELIMINATION');
    const store = storeModule.useTournamentStore.getState();
    expect(store.addPlayer(tournament.id, 'Alan')).toBe(true);
    expect(store.addPlayer(tournament.id, ' alan ')).toBe(false);
    expect(storeModule.useTournamentStore.getState().error).toContain('already on the roster');
    expect(tournamentModule.db.getById(tournament.id)?.players.map((player) => player.displayName)).toEqual(['Alan']);
    expect(store.addPlayer(tournament.id, 'Alan2')).toBe(true);
    expect(store.addPlayer(tournament.id, 'Alan Smith')).toBe(true);
    expect(tournamentModule.db.getById(tournament.id)?.players.map((player) => player.displayName))
      .toEqual(['Alan', 'Alan2', 'Alan Smith']);
  });

  it('reuses saved template settings without copying event state', async () => {
    storage.setItem('tdiab_current_user', JSON.stringify({
      id: 'template-test', name: 'Template Test', email: 'admin@example.invalid',
      role: 'PLATFORM_ADMIN', tier: 'VENUE', status: 'ACTIVE',
      verified: true, venueIds: [], permissions: []
    }));
    const store = storeModule.useTournamentStore.getState();
    const template = store.createTournament('Weekly', 'MODIFIED_ELIMINATION', {
      isTemplate: true, location: 'Club', venueId: 'custom', venueName: 'Club',
      date: '2026-07-14T23:30:00.000Z', tableCount: 6, entryFee: 25, greenFee: 5,
      payoutPositions: 3, winnersRaceTo: 4, losersRaceTo: 2, raceShiftStartRound: null
    });
    store.updateTournament(template.id, {
      addedMoney: 100, deductions: 15, payoutPercentages: [60, 30, 10], seedingMethod: 'RANDOM'
    });
    store.addPlayer(template.id, 'Template entrant');
    const saved = tournamentModule.db.getById(template.id)!;
    expect(saved.players).toHaveLength(1);
    const reused = store.createTournament('Weekly copy', saved.format, {
      ...tournamentModule.getTemplateAdditionalSettings(saved),
      location: saved.location, venueId: saved.venueId, venueName: saved.venueName,
      date: saved.date, tableCount: saved.tableCount, entryFee: saved.entryFee,
      greenFee: saved.greenFee, payoutPositions: saved.payoutPositions,
      winnersRaceTo: saved.winnersRaceTo, losersRaceTo: saved.losersRaceTo,
      raceShiftStartRound: saved.raceShiftStartRound,
      winnersRaceToAfterShift: saved.winnersRaceToAfterShift,
      losersRaceToAfterShift: saved.losersRaceToAfterShift
    });
    const reloaded = tournamentModule.db.getById(reused.id)!;

    expect(reloaded).toMatchObject({
      location: 'Club', venueId: 'custom', venueName: 'Club',
      date: '2026-07-14T23:30:00.000Z', tableCount: 6, entryFee: 25, greenFee: 5,
      payoutPositions: 3, payoutPercentages: [60, 30, 10], addedMoney: 100, deductions: 15,
      seedingMethod: 'RANDOM', winnersRaceTo: 4, losersRaceTo: 2, raceShiftStartRound: null,
      isTemplate: false, players: [], matches: [], bracketGenerated: false, result: null
    });
    expect(reloaded.id).not.toBe(saved.id);
    expect(tournamentModule.TournamentEngine.calculatePayouts(reloaded).totalPool).toBe(85);
  });

  it('persists standard-format races, including race to 11', () => {
    const database = new tournamentModule.TournamentDatabase('standard-race-test');
    const created = database.create('Race to 11', 'DOUBLE_ELIMINATION', {
      winnersRaceTo: 11, losersRaceTo: 11
    });
    const saved = database.getById(created.id)!;
    expect(saved.winnersRaceTo).toBe(11);
    expect(saved.losersRaceTo).toBe(11);
    expect(tournamentModule.getModifiedEliminationRacePlan(saved, 1).winnersRaceTo).toBe(11);
  });

  it('allows exactly each tier limit and rejects the next registration', () => {
    for (const [tier, limit] of [
    ['BASIC', 16],
    ['PRO', 32],
    ['PRO_PLUS', 48],
    ['VENUE', 128]
    ] as const) {
      storage.setItem(
        'tdiab_current_user',
        JSON.stringify({
          id: `test-${tier.toLowerCase()}`,
          name: 'Capacity Test',
          email: 'capacity@example.test',
          role: 'USER',
          tier,
          status: 'ACTIVE',
          verified: false,
          venueIds: [],
          permissions: []
        })
      );

      const tournament = tournamentModule.db.create(`Capacity ${tier}`, 'DOUBLE_ELIMINATION');
      let updated = tournament;
      for (let index = 0; index < limit - 1; index += 1) {
        updated = tournamentModule.TournamentEngine.addPlayer(updated, `Player ${index + 1}`);
      }

      storeModule.useTournamentStore.getState().addPlayer(tournament.id, `Player ${limit}`);
      expect(tournamentModule.db.getById(tournament.id)?.players).toHaveLength(limit);
      expect(storeModule.useTournamentStore.getState().error).toBeNull();

      storeModule.useTournamentStore.getState().addPlayer(tournament.id, 'Over the limit');
      expect(tournamentModule.db.getById(tournament.id)?.players).toHaveLength(limit);
      expect(storeModule.useTournamentStore.getState().error).toContain(`player limit reached for your tier (${limit})`);
    }
  });

  it('rejects roster additions through updates but preserves scoring edits after a downgrade', () => {
    storage.setItem('tdiab_current_user', JSON.stringify({
      id: 'downgrade-test', name: 'Capacity Test', email: 'capacity@example.test',
      role: 'USER', tier: 'BASIC', status: 'ACTIVE', verified: false, venueIds: [], permissions: []
    }));
    let tournament = tournamentModule.db.create('Existing large field', 'SINGLE_ELIMINATION');
    for (let index = 0; index < 17; index += 1) {
      tournament = tournamentModule.TournamentEngine.addPlayer(tournament, `Existing ${index}`);
    }
    const store = storeModule.useTournamentStore.getState();
    const updatedPlayers = tournament.players.map((player, index) => index === 0 ? { ...player, wins: 1 } : player);
    store.updateTournament(tournament.id, { players: updatedPlayers });
    expect(storeModule.useTournamentStore.getState().error).toBeNull();
    expect(tournamentModule.db.getById(tournament.id)?.players[0].wins).toBe(1);
    store.updateTournament(tournament.id, {
      players: [...updatedPlayers, { ...updatedPlayers[0], id: 'new-player' }]
    });
    expect(storeModule.useTournamentStore.getState().error).toContain('player limit reached');
    expect(tournamentModule.db.getById(tournament.id)?.players).toHaveLength(17);
  });

  it('enforces Venue payout limits without restricting internal administrators', async () => {
    const user = {
      id: 'payout-limit-test',
      name: 'Payout Test',
      email: 'payout@example.test',
      role: 'USER',
      tier: 'VENUE',
      status: 'ACTIVE',
      verified: false,
      venueIds: [],
      permissions: []
    };
    storage.setItem('tdiab_current_user', JSON.stringify(user));
    const store = storeModule.useTournamentStore.getState();
    expect(store.createTournament('24 places', 'DOUBLE_ELIMINATION', { payoutPositions: 24 }).payoutPositions).toBe(24);
    expect(() => store.createTournament('25 places', 'DOUBLE_ELIMINATION', { payoutPositions: 25 })).toThrow();
    storage.setItem('tdiab_current_user', JSON.stringify({ ...user, role: 'PLATFORM_ADMIN', verified: true }));
    expect(store.createTournament('Internal 25 places', 'DOUBLE_ELIMINATION', { payoutPositions: 25 }).payoutPositions).toBe(25);
  });

  it('does not mutate the database when local persistence fails', () => {
    const database = new tournamentModule.TournamentDatabase('failed-write-test');
    storage.failWrites = true;

    expect(() => database.create('Unpersisted', 'DOUBLE_ELIMINATION')).toThrow('Unable to save tournament changes');
    expect(database.getStorageError()).toContain('Unable to save tournament changes');
    expect(database.getAll()).toHaveLength(0);
    storage.failWrites = false;
  });

  it('rejects a stale tournament write after another tab saves newer data', () => {
    const firstTab = new tournamentModule.TournamentDatabase('stale-write-test');
    const original = firstTab.create('Concurrent Test', 'DOUBLE_ELIMINATION');
    const secondTab = new tournamentModule.TournamentDatabase('stale-write-test');
    expect(secondTab.getById(original.id)?.name).toBe(original.name);

    firstTab.update({ ...original, name: 'Latest Result' });

    expect(() => secondTab.update({ ...original, name: 'Stale Result' })).toThrow(
      'Tournament data changed in another tab'
    );
    expect(secondTab.getById(original.id)?.name).toBe('Latest Result');
  });

  it('hydrates the active store after another tab changes tournament storage', () => {
    const externalTab = new tournamentModule.TournamentDatabase();
    const externalTournament = externalTab.create('Other Tab Tournament', 'SINGLE_ELIMINATION');

    storageEventHandler?.({ key: 'tdiab_tournaments' });

    expect(storeModule.useTournamentStore.getState().tournaments.some(
      (tournament) => tournament.id === externalTournament.id
    )).toBe(true);
  });
});
