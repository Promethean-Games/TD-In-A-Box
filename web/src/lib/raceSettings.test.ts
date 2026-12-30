import { describe, expect, it } from 'vitest';
import {
  TournamentEngine,
  buildDefaultPayoutPercentages,
  formatRaceSummary,
  getMatchRaceTo,
  normalizeTournament,
  type Match,
  type Tournament,
  type TournamentFormat
} from './tournament';
import { getBroadcastMatchRaceTo } from './broadcastMatch';

function makeTournament(format: TournamentFormat, size: number, winners: number, losers: number): Tournament {
  return TournamentEngine.generateBracket({
    id: `race-${format}-${size}-${winners}-${losers}`,
    name: 'Race',
    format,
    status: 'DRAFT',
    seedingMethod: 'ENTERED',
    tableCount: 2,
    isTemplate: false,
    players: Array.from({ length: size }, (_, index) => ({
      id: `p${index + 1}`, displayName: `Player ${index + 1}`, entryOrder: index + 1, seed: index + 1,
      status: 'REGISTERED' as const, wins: 0, losses: 0, eliminated: false,
      identityMode: 'UNRESOLVED' as const, universalProfileId: null
    })),
    matches: [],
    bracketGenerated: false,
    entryFee: 10,
    greenFee: 0,
    payoutPositions: 2,
    payoutPercentages: buildDefaultPayoutPercentages(2),
    winnersRaceTo: winners,
    losersRaceTo: losers,
    raceShiftStartRound: null,
    winnersRaceToAfterShift: 1,
    losersRaceToAfterShift: 1,
    payouts: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });
}

const playable = (tournament: Tournament) => tournament.matches.filter((match) =>
  match.entrants.length === 2 && (match.state === 'READY' || match.state === 'PENDING') &&
  (match.sourceDependencies ?? []).every((id) => (match.resolvedDependencies ?? []).includes(id)));

function play(tournament: Tournament, check: (match: Match) => void, resetFinal = false): Tournament {
  let current = tournament;
  for (let step = 0; current.status !== 'COMPLETED' && step < current.players.length * 4; step++) {
    const match = playable(current)[0];
    expect(match).toBeTruthy();
    check(match);
    // The losers' side finalist wins the first final to force a reset.
    const winner = resetFinal && match.stage === 'FINAL'
      ? match.entrants.find((id) => current.players.find((player) => player.id === id)!.losses === 1)!
      : match.entrants[0];
    current = TournamentEngine.completeMatch(current, match.id, winner);
  }
  expect(current.status).toBe('COMPLETED');
  return current;
}

const configs: [number, number][] = [[3, 3], [3, 2], [5, 3], [7, 5], [2, 4], [1, 1], [11, 11]];

describe('independent race lengths', () => {
  it.each(configs)('uses %i/%i by bracket side through double elimination', (winners, losers) => {
    for (const size of [2, 3, 5, 8, 13, 16, 33, 128]) {
      const stages = new Set<string>();
      const done = play(makeTournament('DOUBLE_ELIMINATION', size, winners, losers), (match) => {
        stages.add(match.stage!);
        const current = makeRaceSource(winners, losers);
        expect(getMatchRaceTo(current, match)).toBe(match.stage === 'LOSERS' ? losers : winners);
      }, true);
      expect(done.players.filter((player) => player.eliminated)).toHaveLength(size - 1);
      if (size > 2) expect(stages).toContain('RESET_FINAL');
    }
  });

  it.each([3, 1, 11])('uses race to %i throughout single elimination', (race) => {
    for (const size of [2, 5, 16, 33]) {
      play(makeTournament('SINGLE_ELIMINATION', size, race, race), (match) =>
        expect(getMatchRaceTo(makeRaceSource(race, race), match)).toBe(race));
    }
  });

  it('applies live changes only to unstarted matches and persists them', () => {
    const started = TournamentEngine.startTournament(makeTournament('DOUBLE_ELIMINATION', 8, 3, 2));
    const first = playable(started)[0];
    const completed = TournamentEngine.completeMatch(started, first.id, first.entrants[0]);
    const onTable = playable(completed).filter((match) => match.state === 'READY');
    const changed = TournamentEngine.applyRaceSettings(completed, 7, 5);
    const byId = (id: string) => changed.matches.find((match) => match.id === id)!;

    expect(getMatchRaceTo(changed, byId(first.id))).toBe(3);
    expect(onTable.length).toBeGreaterThan(0);
    onTable.forEach((match) => expect(getMatchRaceTo(changed, byId(match.id))).toBe(3));
    const waiting = changed.matches.filter((match) => match.state === 'PENDING' && match.raceTo === undefined);
    expect(waiting.some((match) => match.stage === 'LOSERS')).toBe(true);
    waiting.forEach((match) => expect(getMatchRaceTo(changed, match)).toBe(match.stage === 'LOSERS' ? 5 : 7));

    const reopened = normalizeTournament(JSON.parse(JSON.stringify(changed)))!;
    expect(reopened.matches.map((match) => getMatchRaceTo(reopened, match)))
      .toEqual(changed.matches.map((match) => getMatchRaceTo(changed, match)));
    expect(getBroadcastMatchRaceTo(reopened.matches.find((match) => match.id === first.id)!, reopened)).toBe(3);

    const again = TournamentEngine.applyRaceSettings(changed, 9, 9);
    expect(getMatchRaceTo(again, again.matches.find((match) => match.id === first.id)!)).toBe(3);
  });

  it('rejects invalid values, other formats and completed events', () => {
    const tournament = makeTournament('DOUBLE_ELIMINATION', 4, 3, 2);
    for (const value of [0, 12, 2.5]) {
      expect(() => TournamentEngine.applyRaceSettings(tournament, value, 2)).toThrow('1 to 11');
    }
    expect(() => TournamentEngine.applyRaceSettings({ ...tournament, status: 'COMPLETED' }, 3, 3)).toThrow();
    expect(() => TournamentEngine.applyRaceSettings({ ...tournament, format: 'CHIP_TOURNAMENT' }, 3, 3)).toThrow();
  });

  it('formats race summaries', () => {
    expect(formatRaceSummary(makeRaceSource(3, 3))).toBe('Race to 3');
    expect(formatRaceSummary(makeRaceSource(3, 2))).toBe('Race 3/2');
    expect(formatRaceSummary(makeRaceSource(2, 4))).toBe('Race 2/4');
    expect(formatRaceSummary({ ...makeRaceSource(3, 2), format: 'SINGLE_ELIMINATION' })).toBe('Race to 3');
    expect(formatRaceSummary({ format: 'CHIP_TOURNAMENT', winnersRaceTo: 3 })).toBeNull();
  });
});

function makeRaceSource(winners: number, losers: number) {
  return {
    format: 'DOUBLE_ELIMINATION' as const,
    winnersRaceTo: winners,
    losersRaceTo: losers,
    raceShiftStartRound: null,
    winnersRaceToAfterShift: 1,
    losersRaceToAfterShift: 1
  };
}