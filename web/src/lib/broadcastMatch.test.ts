import { describe, expect, it } from 'vitest';
import { getBroadcastMatchPlayers, getBroadcastMatchRaceTo, getBroadcastTableMatch, getNextBroadcastMatch } from './broadcastMatch';
import { TournamentEngine, assignTournamentTables, buildDefaultPayoutPercentages, type Match, type Player, type Tournament } from './tournament';

function match(id: string, slot: number, entrants: string[]): Match {
  return { id, round: 1, slot, entrants, winnerId: null, loserId: null, state: 'READY', result: null };
}

function player(id: string, wins: number): Player {
  return {
    id, displayName: `Player ${id}`, entryOrder: 0, seed: 0, status: 'ACTIVE',
    wins, losses: 0, eliminated: false, identityMode: 'LOCAL_ONLY', universalProfileId: null
  };
}

describe('broadcast table match', () => {
  const first = match('match-1', 0, ['c', 'd']);
  const fifth = match('match-5', 4, ['a', 'b']);
  const tableMatches = [first, fifth];
  const players = [player('a', 1), player('b', 2), player('c', 3), player('d', 4)];

  it('uses the same table order as the match controls rather than roster order', () => {
    const tableOne = getBroadcastTableMatch(tableMatches, 1);
    expect(tableOne?.id).toBe('match-1');
    expect(getBroadcastMatchPlayers(tableOne, players)).toEqual([
      { id: 'c', name: 'Player c', score: 3 },
      { id: 'd', name: 'Player d', score: 4 }
    ]);
    expect(getBroadcastTableMatch(tableMatches, 2)?.id).toBe('match-5');
  });

  describe('broadcast race target', () => {
    const tournament = {
      format: 'MODIFIED_ELIMINATION', winnersRaceTo: 5, losersRaceTo: 3,
      raceShiftStartRound: 3, winnersRaceToAfterShift: 2, losersRaceToAfterShift: 1
    } as Tournament;

    it('uses the match stage and the race shift for the actual round', () => {
      expect(getBroadcastMatchRaceTo({ ...match('w', 0, []), stage: 'WINNERS' }, tournament)).toBe(5);
      expect(getBroadcastMatchRaceTo({ ...match('l', 0, []), stage: 'LOSERS' }, tournament)).toBe(3);
      expect(getBroadcastMatchRaceTo({ ...match('w2', 0, []), stage: 'WINNERS', round: 3 }, tournament)).toBe(2);
      expect(getBroadcastMatchRaceTo({ ...match('l2', 0, []), stage: 'LOSERS', round: 3 }, tournament)).toBe(1);
      expect(getBroadcastMatchRaceTo(null, tournament)).toBeUndefined();
    });
  });

  it('does not substitute an unrelated match when the table is unmapped or empty', () => {
    for (const table of [null, 0, -1, 1.5, 3]) {
      expect(getBroadcastTableMatch(tableMatches, table)).toBeNull();
    }
    expect(getBroadcastMatchPlayers(null, players)).toEqual([
      { id: '', name: 'Open table', score: 0 },
      { id: '', name: 'Open table', score: 0 }
    ]);
  });

  it('preserves entrant order and handles an unknown player', () => {
    expect(getBroadcastMatchPlayers(match('unknown', 0, ['missing', 'a']), players)).toEqual([
      { id: '', name: 'Open table', score: 0 },
      { id: 'a', name: 'Player a', score: 1 }
    ]);
  });

  it('keeps ongoing matches on their tables and fills the vacancy with the first waiting match', () => {
    const waiting = { ...match('waiting', 2, ['e', 'f']), state: 'PENDING' as const };
    const assignments = assignTournamentTables(tableMatches, 2);
    const after = assignTournamentTables([fifth, { ...waiting, state: 'READY' }], 2, assignments);
    expect(assignments).toEqual({ 1: 'match-1', 2: 'match-5' });
    expect(after).toEqual({ 1: 'waiting', 2: 'match-5' });
    expect(getBroadcastTableMatch([fifth, waiting], 2, after)?.id).toBe('match-5');
    expect(getNextBroadcastMatch([fifth, waiting], { 2: fifth.id })?.id).toBe('waiting');
  });

  it.each([
    { playerCount: 16, expectedSlot: 0 },
    { playerCount: 12, expectedSlot: 4 }
  ])('selects the first playable table at tournament start with $playerCount players', ({ playerCount, expectedSlot }) => {
    const entrants = Array.from({ length: playerCount }, (_, index) => ({
      ...player(String(index + 1), 0),
      seed: index + 1,
      entryOrder: index + 1
    }));
    const tournament: Tournament = {
      id: `broadcast-${playerCount}`, name: 'Broadcast test', format: 'DOUBLE_ELIMINATION',
      status: 'DRAFT', seedingMethod: 'ENTERED', tableCount: 2, isTemplate: false,
      players: entrants, matches: [], bracketGenerated: false, entryFee: 10, greenFee: 0,
      payoutPositions: 3, payoutPercentages: buildDefaultPayoutPercentages(3),
      winnersRaceTo: 1, losersRaceTo: 1, raceShiftStartRound: null,
      winnersRaceToAfterShift: 1, losersRaceToAfterShift: 1, payouts: [],
      createdAt: '', updatedAt: ''
    };
    const started = TournamentEngine.startTournament(TournamentEngine.generateBracket(tournament));
    const tableMatches = started.matches
      .filter((entry) => entry.state === 'READY' || entry.state === 'IN_PROGRESS')
      .sort((a, b) => a.round - b.round || a.slot - b.slot);
    const selected = getBroadcastTableMatch(tableMatches, 1);
    expect(selected?.slot).toBe(expectedSlot);
    expect(getBroadcastMatchPlayers(selected, entrants).map((entry) => entry.id)).toEqual(selected?.entrants);
    const firstTable = started.tableAssignments?.['1'];
    const secondTable = started.tableAssignments?.['2'];
    const firstMatch = started.matches.find((entry) => entry.id === firstTable)!;
    const progressed = TournamentEngine.completeMatch(started, firstMatch.id, firstMatch.entrants[0]);
    expect(progressed.tableAssignments?.['2']).toBe(secondTable);
    expect(progressed.tableAssignments?.['1']).not.toBe(firstTable);
  });
});
