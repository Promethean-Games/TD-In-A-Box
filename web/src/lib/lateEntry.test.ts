import { describe, expect, it } from 'vitest';
import { TournamentEngine, normalizeTournament, type Tournament, type TournamentFormat } from './tournament';

function fixture(format: TournamentFormat, size: number): Tournament {
  const tournament = normalizeTournament({
    id: `late-${format}-${size}`, name: 'Late entry', format, tableCount: 2,
    payoutPositions: 1, payoutPercentages: [100], entryFee: 10, greenFee: 2,
    players: Array.from({ length: size }, (_, i) => ({
      id: `p${i}`, displayName: `Player ${i}`, seed: i + 1, entryOrder: i + 1,
      status: 'REGISTERED', wins: 0, losses: 0, eliminated: false,
      identityMode: 'LOCAL_ONLY', universalProfileId: null
    }))
  });
  if (!tournament) throw new Error('Invalid tournament fixture');
  return TournamentEngine.startTournament(TournamentEngine.generateBracket(tournament));
}

describe.each(['SINGLE_ELIMINATION', 'DOUBLE_ELIMINATION', 'MODIFIED_ELIMINATION', 'CHIP_TOURNAMENT'] as const)('%s late entrants', (format) => {
  it('fills all available opening BYEs, recalculates fees, and plays through completion', () => {
    for (let size = 3; size <= 15; size += 1) {
      let tournament = fixture(format, size);
      const capacity = 2 ** Math.ceil(Math.log2(size));
      for (let i = size; i < capacity; i += 1) {
        const bye = TournamentEngine.eligibleLateEntryByes(tournament)[0];
        expect(bye, `missing BYE for ${size} to ${i}`).toBeDefined();
        tournament = TournamentEngine.addLatePlayer(tournament, `Late ${i}`, bye.id);
        expect(tournament.matches.find((match) => match.id === bye.id)?.entrants).toHaveLength(2);
        expect(TournamentEngine.calculatePayouts(tournament).totalPool).toBe((i + 1) * 8);
      }
      expect(TournamentEngine.eligibleLateEntryByes(tournament)).toHaveLength(0);
      let steps = 0;
      while (tournament.status !== 'COMPLETED' && steps < capacity * 4) {
        const ready = tournament.matches.find((match) => match.entrants.length === 2 &&
          match.state !== 'COMPLETE' && match.state !== 'BYE' &&
          (match.sourceDependencies ?? []).every((dependency) => (match.resolvedDependencies ?? []).includes(dependency)));
        expect(ready, `stalled for ${format} ${size}`).toBeDefined();
        tournament = TournamentEngine.completeMatch(tournament, ready!.id, ready!.entrants[0]);
        steps += 1;
      }
      expect(tournament.status).toBe('COMPLETED');
      expect(tournament.players).toHaveLength(capacity);
      if (format === 'DOUBLE_ELIMINATION') {
        expect(tournament.players.filter((player) => player.eliminated)).toHaveLength(capacity - 1);
        expect(tournament.players.filter((player) => player.eliminated).every((player) => player.losses === 2)).toBe(true);
      }
    }
  });

  it('preserves unrelated completed matches and rejects affected started or completed matches', () => {
    let tournament = fixture(format, 5);
    const bye = TournamentEngine.eligibleLateEntryByes(tournament)[0];
    const other = tournament.matches.find((match) => match.round === 1 && match.entrants.length === 2)!;
    tournament = TournamentEngine.completeMatch(tournament, other.id, other.entrants[0], '5-3');
    const previous = tournament.matches.find((match) => match.id === other.id);
    const next = TournamentEngine.addLatePlayer(tournament, 'Late player', bye.id);
    expect(next.matches.find((match) => match.id === other.id)).toEqual(previous);
    const path = tournament.format === 'DOUBLE_ELIMINATION'
      ? tournament.matches.find((match) => (match.sourceDependencies ?? []).includes(`${bye.id}:W`))
      : tournament.matches.find((match) => match.round === 2 && match.slot === Math.floor(bye.slot / 2));
    if (!path) throw new Error('Missing BYE destination');
    for (const state of ['IN_PROGRESS', 'COMPLETE'] as const) {
      const locked = { ...tournament, matches: tournament.matches.map((match) => match.id === path.id ? { ...match, state } : match) };
      expect(TournamentEngine.eligibleLateEntryByes(locked).some((match) => match.id === bye.id)).toBe(false);
      expect(() => TournamentEngine.addLatePlayer(locked, 'Not allowed', bye.id)).toThrow('no longer available');
    }
  });

  it('keeps an unrelated in-progress match and its table assignment', () => {
    let tournament = fixture(format, 9);
    const active = tournament.matches.find((match) => match.round === 1 && match.entrants.length === 2)!;
    tournament = {
      ...tournament,
      matches: tournament.matches.map((match) => match.id === active.id ? { ...match, state: 'IN_PROGRESS' } : match),
      tableAssignments: { '1': active.id }
    };
    const bye = TournamentEngine.eligibleLateEntryByes(tournament)[0];
    expect(bye).toBeDefined();
    const previous = tournament.matches.find((match) => match.id === active.id);
    const next = TournamentEngine.addLatePlayer(tournament, 'Late player', bye.id);
    expect(next.matches.find((match) => match.id === active.id)).toEqual(previous);
    expect(next.tableAssignments?.['1']).toBe(active.id);
  });

  it('rejects invalid payouts without adding the player', () => {
    const tournament = { ...fixture(format, 5), greenFee: 11 };
    const bye = TournamentEngine.eligibleLateEntryByes(tournament)[0];
    expect(() => TournamentEngine.addLatePlayer(tournament, 'Late player', bye.id)).toThrow('Adjust the payout settings');
    expect(tournament.players).toHaveLength(5);
  });
});

it('does not alter legacy double-elimination brackets without dependencies', () => {
  const tournament = fixture('DOUBLE_ELIMINATION', 5);
  const legacy = { ...tournament, matches: tournament.matches.map((match) => ({ ...match, sourceDependencies: [] })) };
  expect(TournamentEngine.eligibleLateEntryByes(legacy)).toHaveLength(0);
});

it('rejects late entry when the new field size makes the payout cutoff split a tie', () => {
  const tournament = {
    ...fixture('SINGLE_ELIMINATION', 3),
    payoutPositions: 3,
    payoutPercentages: [50, 30, 20]
  };
  expect(TournamentEngine.calculatePayouts(tournament).calculation?.ok).toBe(true);
  const bye = TournamentEngine.eligibleLateEntryByes(tournament)[0];
  expect(() => TournamentEngine.addLatePlayer(tournament, 'Late player', bye.id)).toThrow('payout cutoff splits');
  expect(tournament.players).toHaveLength(3);
});
