import { describe, expect, it } from 'vitest';
import {
  TournamentEngine,
  buildDefaultPayoutPercentages,
  calculatePrizeContributionPerPlayer,
  getTournamentMatchQueue,
  normalizeTournament,
  normalizePayoutPercentages,
  type Tournament
} from './tournament';

function createTournamentFixture(overrides: Partial<Tournament> = {}): Tournament {
  return {
    id: 'fixture',
    name: 'Fixture',
    format: 'SINGLE_ELIMINATION',
    status: 'DRAFT',
    seedingMethod: 'ENTERED',
    tableCount: 2,
    isTemplate: false,
    players: [
      { id: 'p1', displayName: 'Player 1', entryOrder: 1, seed: 1, status: 'REGISTERED', wins: 0, losses: 0, eliminated: false, identityMode: 'UNRESOLVED', universalProfileId: null },
      { id: 'p2', displayName: 'Player 2', entryOrder: 2, seed: 2, status: 'REGISTERED', wins: 0, losses: 0, eliminated: false, identityMode: 'UNRESOLVED', universalProfileId: null },
      { id: 'p3', displayName: 'Player 3', entryOrder: 3, seed: 3, status: 'REGISTERED', wins: 0, losses: 0, eliminated: false, identityMode: 'UNRESOLVED', universalProfileId: null },
      { id: 'p4', displayName: 'Player 4', entryOrder: 4, seed: 4, status: 'REGISTERED', wins: 0, losses: 0, eliminated: false, identityMode: 'UNRESOLVED', universalProfileId: null },
      { id: 'p5', displayName: 'Player 5', entryOrder: 5, seed: 5, status: 'REGISTERED', wins: 0, losses: 0, eliminated: false, identityMode: 'UNRESOLVED', universalProfileId: null },
      { id: 'p6', displayName: 'Player 6', entryOrder: 6, seed: 6, status: 'REGISTERED', wins: 0, losses: 0, eliminated: false, identityMode: 'UNRESOLVED', universalProfileId: null },
      { id: 'p7', displayName: 'Player 7', entryOrder: 7, seed: 7, status: 'REGISTERED', wins: 0, losses: 0, eliminated: false, identityMode: 'UNRESOLVED', universalProfileId: null }
    ],
    matches: [],
    bracketGenerated: false,
    entryFee: 10,
    greenFee: 0,
    payoutPositions: 3,
    payoutPercentages: buildDefaultPayoutPercentages(3),
    winnersRaceTo: 1,
    losersRaceTo: 1,
    raceShiftStartRound: null,
    winnersRaceToAfterShift: 1,
    losersRaceToAfterShift: 1,
    payouts: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides
  };
}

describe('tournament payout calculations', () => {
  it('defaults legacy events to standard and restricts standalone bracket progression', () => {
    const legacy = createTournamentFixture();
    expect(normalizeTournament(legacy)?.eventType).toBe('STANDARD');
    const match = createTournamentFixture({ eventType: 'STANDALONE_MATCH' });
    expect(normalizeTournament(match)?.eventType).toBe('STANDALONE_MATCH');
    expect(() => TournamentEngine.generateBracket(match)).toThrow('two distinct players and one table');
    expect(() => TournamentEngine.startTournament(match)).toThrow('match controls');
    expect(() => TournamentEngine.completeMatch(match, 'match', 'p1')).toThrow('match controls');
  });

  it('generates the same single final as a standard two-player event and assigns table one', () => {
    const base = createTournamentFixture({
      id: 'two-player-standard', tableCount: 1, players: makePlayers(2),
      payoutPositions: 1, payoutPercentages: [100]
    });
    const standard = TournamentEngine.generateBracket(base);
    const standalone = TournamentEngine.generateBracket({
      ...base, id: 'two-player-standalone', eventType: 'STANDALONE_MATCH'
    });
    const comparableMatch = (match: Tournament['matches'][number]) => ({ ...match, id: '' });
    expect(standalone.matches.map(comparableMatch)).toEqual(standard.matches.map(comparableMatch));
    expect(standalone.matches).toHaveLength(1);
    expect(standalone.matches[0]).toMatchObject({ round: 1, slot: 0, entrants: ['p1', 'p2'], state: 'PENDING' });
    expect(standalone.tableAssignments).toEqual({ '1': standalone.matches[0].id });
    expect(() => TournamentEngine.generateBracket(standalone)).toThrow();
    expect(() => TournamentEngine.completeMatch(standalone, standalone.matches[0].id, 'p1')).toThrow('match controls');
  });

  it('rejects invalid standalone bracket configurations', () => {
    const base = createTournamentFixture({
      eventType: 'STANDALONE_MATCH', tableCount: 1, players: makePlayers(2)
    });
    for (const invalid of [
      { ...base, format: 'DOUBLE_ELIMINATION' as const },
      { ...base, players: makePlayers(3) },
      { ...base, players: [base.players[0], base.players[0]] },
      { ...base, tableCount: 2 },
      { ...base, status: 'ACTIVE' as const },
      { ...base, isTemplate: true }
    ]) {
      expect(() => TournamentEngine.generateBracket(invalid)).toThrow('two distinct players and one table');
    }
  });

  it('uses the canonical seeded bye slots and cross-platform feeder IDs', () => {
    const tournament = TournamentEngine.generateBracket(
      createTournamentFixture({ id: 'canonical-five-web', format: 'DOUBLE_ELIMINATION', players: makePlayers(5) })
    );
    const opening = tournament.matches
      .filter((match) => match.stage === 'WINNERS' && match.round === 1)
      .sort((a, b) => a.slot - b.slot);
    expect(opening.map((match) => [match.id, match.entrants])).toEqual([
      ['wb-r1-1', ['p1']],
      ['wb-r1-2', ['p2']],
      ['wb-r1-3', ['p3']],
      ['wb-r1-4', ['p4', 'p5']]
    ]);
    expect(opening[3].loserDestination).toBe('lb-s1-2');
    expect(tournament.matches.find((match) => match.id === 'lb-s1-1')?.sourceDependencies).toEqual([
      'wb-r1-1:L',
      'wb-r1-2:L'
    ]);
  });

  it('keeps empty feeder placeholders out of the active match queue', () => {
    const tournament = TournamentEngine.startTournament(TournamentEngine.generateBracket(
      createTournamentFixture({
        id: 'active-double-elimination-queue',
        format: 'DOUBLE_ELIMINATION',
        players: makePlayers(10)
      })
    ));
    const queue = getTournamentMatchQueue(tournament.matches);

    expect(queue.map((match) => match.id)).toContain('wb-r1-7');
    expect(queue.map((match) => match.id)).toContain('wb-r1-8');
    expect(queue.every((match) => match.entrants.length === 2 && match.entrants[0] !== match.entrants[1])).toBe(true);
  });

  it('uses total entry minus green fee for each player contribution', () => {
    expect(calculatePrizeContributionPerPlayer(10, 3)).toBe(7);
    expect(calculatePrizeContributionPerPlayer(10, 11)).toBe(0);
  });

  it('computes a 70 dollar pool for 7 players at 10 entry and 0 green fee', () => {
    const tournament = createTournamentFixture({ entryFee: 10, greenFee: 0, payoutPositions: 4, payoutPercentages: buildDefaultPayoutPercentages(4) });
    const result = TournamentEngine.calculatePayouts(tournament);
    expect(result.totalPool).toBe(70);
    expect(result.payouts.reduce((sum, row) => sum + row.amount, 0)).toBe(70);
  });

  it('normalizes payout percentages to 1 percent increments totaling 100', () => {
    const normalized = normalizePayoutPercentages([33, 33, 34], 3);
    expect(normalized.reduce((sum, value) => sum + value, 0)).toBe(100);
    normalized.forEach((value) => {
      expect(value % 1).toBe(0);
    });
  });

  it('limits ready matches to configured table count when tournament starts', () => {
    const entrants = Array.from({ length: 21 }, (_, index) => ({
      id: `player-${index + 1}`,
      displayName: `Player ${index + 1}`,
      entryOrder: index + 1,
      seed: index + 1,
      status: 'REGISTERED' as const,
      wins: 0,
      losses: 0,
      eliminated: false,
      identityMode: 'UNRESOLVED' as const,
      universalProfileId: null
    }));

    const baseTournament = createTournamentFixture({
      players: entrants,
      tableCount: 2,
      payoutPositions: 3,
      payoutPercentages: buildDefaultPayoutPercentages(3)
    });

    const withBracket = TournamentEngine.generateBracket(baseTournament);
    const activeTournament = TournamentEngine.startTournament(withBracket);
    const readyMatchCount = activeTournament.matches.filter((match) => match.state === 'READY').length;

    expect(readyMatchCount).toBe(2);
  });

  it('normalizes modified elimination race settings with sane defaults and cap', () => {
    const normalized = normalizeTournament({
      ...createTournamentFixture(),
      format: 'MODIFIED_ELIMINATION',
      winnersRaceTo: 99,
      losersRaceTo: 0
    });
    expect(normalized?.winnersRaceTo).toBe(10);
    expect(normalized?.losersRaceTo).toBe(1);
  });

  it('defaults modified elimination to a real race profile instead of a basic 1/1 fallback', () => {
    const normalized = normalizeTournament({
      ...createTournamentFixture(),
      format: 'MODIFIED_ELIMINATION',
      winnersRaceTo: undefined,
      losersRaceTo: undefined,
      raceShiftStartRound: undefined,
      winnersRaceToAfterShift: undefined,
      losersRaceToAfterShift: undefined
    });

    expect(normalized?.format).toBe('MODIFIED_ELIMINATION');
    expect(normalized?.winnersRaceTo).toBe(2);
    expect(normalized?.losersRaceTo).toBe(1);
    expect(normalized?.raceShiftStartRound).toBe(3);
  });

  it('propagates completed results to later bracket rounds without stale references', () => {
    let tournament = createTournamentFixture({
      players: Array.from({ length: 8 }, (_, index) => ({
        id: `player-${index + 1}`,
        displayName: `Player ${index + 1}`,
        entryOrder: index + 1,
        seed: index + 1,
        status: 'REGISTERED' as const,
        wins: 0,
        losses: 0,
        eliminated: false,
        identityMode: 'UNRESOLVED' as const,
        universalProfileId: null
      }))
    });

    tournament = TournamentEngine.generateBracket(tournament);
    tournament = TournamentEngine.startTournament(tournament);

    const roundOneMatch = tournament.matches.find((match) => match.round === 1 && match.slot === 0)!;
    const next = TournamentEngine.completeMatch(tournament, roundOneMatch.id, roundOneMatch.entrants[0]);

    const roundTwoMatch = next.matches.find((match) => match.round === 2 && match.slot === 0)!;
    expect(roundTwoMatch.entrants).toEqual([roundOneMatch.entrants[0]]);
    expect(roundTwoMatch.state).toBe('PENDING');
    expect(next.matches).not.toBe(tournament.matches);
  });

  it('completes double-elimination fields from two through 128 with byes and resets', () => {
    let simulations = 0;
    for (let size = 2; size <= 128; size += 1) {
      for (const policy of ['HIGH_SEED', 'LOW_SEED', 'RANDOM', 'RESET'] as const) {
        simulateDoubleElimination(size, policy, size * 31 + simulations, simulations % 2 === 1);
        simulations += 1;
      }
    }
    expect(simulations).toBe(508);
  }, 180_000);

  it('completes every single-elimination field from 101 through 128 with only necessary byes', () => {
    for (let size = 101; size <= 128; size += 1) {
      let tournament = TournamentEngine.generateBracket(createTournamentFixture({
        id: `single-large-${size}`, format: 'SINGLE_ELIMINATION', players: makePlayers(size)
      }));
      const opening = tournament.matches.filter((match) => match.round === 1);
      expect(opening).toHaveLength(64);
      expect(opening.filter((match) => match.state === 'BYE')).toHaveLength(128 - size);
      expect(opening.flatMap((match) => match.entrants)).toHaveLength(size);
      expect(new Set(opening.flatMap((match) => match.entrants)).size).toBe(size);
      tournament = TournamentEngine.startTournament(tournament);
      let played = 0;
      while (tournament.status !== 'COMPLETED' && played < size) {
        const match = tournament.matches.find((entry) =>
          entry.entrants.length === 2 && (entry.state === 'READY' || entry.state === 'PENDING'));
        expect(match, `stalled at ${size} players after ${played} matches`).toBeDefined();
        const winnerId = match!.entrants[0];
        tournament = TournamentEngine.completeMatch(tournament, match!.id, winnerId, '5-3');
        expect(tournament.matches.find((entry) => entry.id === match!.id)?.result?.score).toBe('5-3');
        played += 1;
      }
      expect(tournament.status).toBe('COMPLETED');
      expect(played).toBe(size - 1);
      expect(tournament.players.filter((player) => player.eliminated)).toHaveLength(size - 1);
      expect(tournament.players.filter((player) => player.losses === 0)).toHaveLength(1);
      expect(tournament.players.filter((player) => player.losses === 1)).toHaveLength(size - 1);
      const final = tournament.matches.find((match) => match.round === 7 && match.slot === 0);
      expect(final?.winnerId).toBe(tournament.players.find((player) => !player.eliminated)?.id);
      expect(final?.state).toBe('COMPLETE');
    }
  }, 180_000);

  it('rejects scoring or scheduling unresolved and automatic-bye matches', () => {
    const tournament = TournamentEngine.generateBracket(
      createTournamentFixture({ format: 'DOUBLE_ELIMINATION', players: makePlayers(5) })
    );
    const bye = tournament.matches.find((match) => match.stage === 'WINNERS' && match.state === 'BYE');
    expect(bye).toBeDefined();
    expect(() => TournamentEngine.completeMatch(tournament, bye!.id, bye!.winnerId!)).toThrow(
      'Only a resolved match with two different players can be scored.'
    );
    const unresolved = tournament.matches.find((match) => match.stage === 'LOSERS' && match.state === 'PENDING');
    expect(unresolved).toBeDefined();
    expect(() => TournamentEngine.completeMatch(tournament, unresolved!.id, 'p1')).toThrow(
      'Only a resolved match with two different players can be scored.'
    );
  });

  it('preserves double-elimination routing state across JSON save and reload', () => {
    let tournament = TournamentEngine.startTournament(TournamentEngine.generateBracket(
      createTournamentFixture({ format: 'DOUBLE_ELIMINATION', players: makePlayers(13) })
    ));
    const ready = tournament.matches.find((match) => match.state === 'READY' && match.entrants.length === 2)!;
    tournament = TournamentEngine.completeMatch(tournament, ready.id, ready.entrants[0], '5-3');
    const reopened = normalizeTournament(JSON.parse(JSON.stringify(tournament)) as Partial<Tournament>);
    expect(reopened).not.toBeNull();
    expect(reopened?.matches).toEqual(tournament.matches);
    expect(reopened?.matches.some((match) => (match.sourceDependencies ?? []).length > 0)).toBe(true);
    expect(reopened?.matches.find((match) => match.id === ready.id)?.result?.score).toBe('5-3');
    expect(reopened?.players).toEqual(tournament.players);
    expect(reopened?.result).toBeNull();
  });

  it('does not count a duplicate result submission twice', () => {
    const tournament = TournamentEngine.startTournament(
      TournamentEngine.generateBracket(
        createTournamentFixture({ format: 'DOUBLE_ELIMINATION', players: makePlayers(5) })
      )
    );
    const match = tournament.matches.find((candidate) => candidate.state === 'READY')!;
    const afterFirst = TournamentEngine.completeMatch(tournament, match.id, match.entrants[0]);
    const afterDuplicate = TournamentEngine.completeMatch(afterFirst, match.id, match.entrants[0]);
    expect(afterDuplicate.players).toEqual(afterFirst.players);
    expect(afterDuplicate.matches).toEqual(afterFirst.matches);
  });

  it('backfills legacy players without identity mode data', () => {
    const normalized = normalizeTournament({
      ...createTournamentFixture(),
      players: [
        {
          id: 'legacy-player',
          displayName: 'Legacy Player',
          entryOrder: 1,
          seed: 1,
          status: 'REGISTERED',
          wins: 0,
          losses: 0,
          eliminated: false,
          identityMode: 'UNRESOLVED',
          universalProfileId: null
        }
      ]
    });

    expect(normalized?.players[0]?.identityMode).toBe('UNRESOLVED');
    expect(normalized?.players[0]?.universalProfileId).toBeNull();
  });
});

function makePlayers(size: number): Tournament['players'] {
  return Array.from({ length: size }, (_, index) => ({
    id: `p${index + 1}`,
    displayName: `Player ${index + 1}`,
    entryOrder: index + 1,
    seed: index + 1,
    status: 'REGISTERED' as const,
    wins: 0,
    losses: 0,
    eliminated: false,
    identityMode: 'UNRESOLVED' as const,
    universalProfileId: null
  }));
}

function simulateDoubleElimination(
  size: number,
  policy: 'HIGH_SEED' | 'LOW_SEED' | 'RANDOM' | 'RESET',
  seed: number,
  reverseReadyOrder: boolean
): void {
  let tournament = TournamentEngine.generateBracket(
    createTournamentFixture({
      id: `web-de-${size}-${policy}-${seed}`,
      format: 'DOUBLE_ELIMINATION',
      players: makePlayers(size),
      tableCount: 2,
      payoutPositions: size === 128 ? 24 : 3,
      payoutPercentages: buildDefaultPayoutPercentages(size === 128 ? 24 : 3)
    })
  );
  const bracketSize = 2 ** Math.ceil(Math.log2(size));
  const openingMatches = tournament.matches.filter(
    (match) => match.stage === 'WINNERS' && match.round === 1
  );
  expect(openingMatches).toHaveLength(bracketSize / 2);
  expect(openingMatches.filter((match) => match.state === 'BYE')).toHaveLength(bracketSize - size);
  expect(openingMatches.every((match) => match.entrants.length > 0)).toBe(true);

  tournament = TournamentEngine.startTournament(tournament);
  let randomState = seed >>> 0;
  const randomIndex = (length: number) => {
    randomState = (randomState * 1664525 + 1013904223) >>> 0;
    return randomState % length;
  };
  let playedMatches = 0;
  let steps = 0;
  while (tournament.status !== 'COMPLETED' && steps < size * 4) {
    const ready = tournament.matches.filter(
      (match) =>
        match.entrants.length === 2 &&
        (match.state === 'READY' || match.state === 'PENDING') &&
        (match.sourceDependencies ?? []).every((dependency) =>
          (match.resolvedDependencies ?? []).includes(dependency)
        )
    );
    expect(ready.length, `stalled n=${size}, ${policy}`).toBeGreaterThan(0);
    const match = reverseReadyOrder ? ready[ready.length - 1] : ready[0];
    const winnerId =
      policy === 'RESET' && match.stage === 'FINAL'
        ? match.entrants.find((id) => tournament.players.find((player) => player.id === id)?.losses === 1)!
        : policy === 'RESET' && match.stage === 'RESET_FINAL'
          ? match.entrants[0]
          : policy === 'HIGH_SEED'
            ? match.entrants.reduce((best, id) =>
                tournament.players.find((player) => player.id === id)!.seed <
                tournament.players.find((player) => player.id === best)!.seed
                  ? id
                  : best
              )
            : policy === 'LOW_SEED'
              ? match.entrants.reduce((best, id) =>
                  tournament.players.find((player) => player.id === id)!.seed >
                  tournament.players.find((player) => player.id === best)!.seed
                    ? id
                    : best
                )
              : match.entrants[randomIndex(match.entrants.length)];
    tournament = TournamentEngine.completeMatch(tournament, match.id, winnerId, '5-3');
    playedMatches += 1;
    steps += 1;
  }

  expect(tournament.status, `n=${size}, ${policy}`).toBe('COMPLETED');
  if (size === 128) {
    const calculation = TournamentEngine.calculatePayouts(tournament);
    expect(calculation.calculation?.ok).toBe(true);
    expect(calculation.payouts).toHaveLength(24);
    expect(Math.round(calculation.payouts.reduce((sum, payout) => sum + payout.amount, 0) * 100)).toBe(128000);
  }
  const championId = tournament.matches.find((match) => match.stage === 'RESET_FINAL')?.winnerId ??
    tournament.matches.find((match) => match.stage === 'FINAL')?.winnerId;
  expect(championId).toBeTruthy();
  expect(tournament.result?.winnerId).toBe(championId);
  expect(tournament.result?.standings).toHaveLength(size);
  expect(tournament.players.filter((player) => player.eliminated)).toHaveLength(size - 1);
  expect(tournament.players.find((player) => player.id === championId)?.losses).toBeLessThanOrEqual(1);
  expect(tournament.players.filter((player) => player.id !== championId).every((player) => player.losses === 2)).toBe(true);
  expect(tournament.matches.filter((match) => match.state === 'COMPLETE')).toHaveLength(playedMatches);
  expect([2 * size - 2, 2 * size - 1]).toContain(playedMatches);
  expect(tournament.matches.some((match) => ['PENDING', 'READY', 'IN_PROGRESS'].includes(match.state))).toBe(false);
  expect(tournament.matches.filter((match) => match.state === 'COMPLETE').every(
    (match) => match.entrants.length === 2 && match.winnerId !== match.loserId && match.result?.score !== 'BYE'
  )).toBe(true);
  expect(tournament.matches.filter((match) => match.state === 'BYE').every(
    (match) => match.result?.score === undefined || match.result.score === 'BYE'
  )).toBe(true);
  expect(tournament.matches.filter((match) => match.state === 'BYE').flatMap((match) => match.resolvedDependencies ?? [])
    .every((dependency) => tournament.matches.some(
      (source) => source.id === dependency.substring(0, dependency.lastIndexOf(':')) && ['BYE', 'COMPLETE'].includes(source.state)
    ))).toBe(true);
  if (policy === 'RESET') {
    expect(tournament.matches.find((match) => match.stage === 'RESET_FINAL')?.state).toBe('COMPLETE');
  }
  if (policy === 'HIGH_SEED') {
    expect(tournament.matches.some((match) => match.stage === 'RESET_FINAL')).toBe(false);
    expect(tournament.players.find((player) => player.id === championId)?.losses).toBe(0);
  }
}

it('calls players with byes before repeat-only matches when both are available', () => {
  let event = TournamentEngine.startTournament(TournamentEngine.generateBracket(
    createTournamentFixture({
      id: 'de-debut-priority', format: 'DOUBLE_ELIMINATION',
      players: makePlayers(12), tableCount: 1
    })
  ));
  while (event.status === 'ACTIVE') {
    const queue = getTournamentMatchQueue(event.matches);
    const next = queue.find(match => match.state === 'READY')!;
    const played = new Set(event.matches.filter(m => m.state === 'COMPLETE').flatMap(m => m.entrants));
    if (queue.some(m => m.entrants.some(id => !played.has(id)))) {
      expect(next.entrants.some(id => !played.has(id))).toBe(true);
    }
    event = TournamentEngine.completeMatch(event, next.id, next.entrants[0]);
  }
});
