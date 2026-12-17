import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TournamentEngine, type Match, type Tournament } from './tournament';

interface DifferentialFixture {
  id: string;
  name: string;
  format: 'DOUBLE_ELIMINATION';
  participantCount: number;
  tableCount: number;
  seedingMethod: 'ENTERED';
  finalsConfiguration: 'RESET_IF_NEEDED';
  completionOrder: 'READY_MATCH_ID_ASC';
  winnerPolicy: 'HIGH_SEED_WITH_LOSERS_FINAL_RESET';
}

describe('shared Kotlin and web tournament engine differential', () => {
  it('matches the normalized bracket after every result, including reset finals', () => {
    const repositoryRoot = resolve(process.cwd(), '..');
    const fixture = JSON.parse(
      readFileSync(resolve(repositoryRoot, 'test-fixtures/double-elimination-differential.json'), 'utf8')
    ) as DifferentialFixture;
    const gradleWrapper = resolve(repositoryRoot, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
    const gradleOutput =
      process.platform === 'win32'
        ? execFileSync(
            process.env.ComSpec ?? 'cmd.exe',
            ['/d', '/c', 'gradlew.bat :shared:runTournamentDifferential --quiet'],
            {
              cwd: repositoryRoot,
              encoding: 'utf8',
              maxBuffer: 8 * 1024 * 1024,
              windowsVerbatimArguments: true
            }
          )
        : execFileSync(resolve(repositoryRoot, 'gradlew'), [':shared:runTournamentDifferential', '--quiet'], {
            cwd: repositoryRoot,
            encoding: 'utf8',
            maxBuffer: 8 * 1024 * 1024
          });
    const kotlinTraceLine = gradleOutput.split(/\r?\n/).find((line) => line.trimStart().startsWith('[{'));
    expect(kotlinTraceLine, gradleOutput).toBeDefined();
    const kotlinTrace = JSON.parse(kotlinTraceLine!) as unknown[];
    const webTrace = simulateWebFixture(fixture);

    expect(webTrace).toHaveLength(26);
    expect(webTrace).toHaveLength(kotlinTrace.length);
    webTrace.forEach((snapshot, index) => {
      expect(snapshot, `normalized state after advancement ${index}`).toEqual(kotlinTrace[index]);
    });
  }, 180_000);
});

function simulateWebFixture(fixture: DifferentialFixture): unknown[] {
  const players: Tournament['players'] = Array.from({ length: fixture.participantCount }, (_, index) => ({
    id: `p${index + 1}`,
    displayName: `Player ${index + 1}`,
    entryOrder: index + 1,
    seed: index + 1,
    status: 'REGISTERED',
    wins: 0,
    losses: 0,
    eliminated: false,
    identityMode: 'UNRESOLVED',
    universalProfileId: null
  }));
  let tournament: Tournament = {
    id: fixture.id,
    name: fixture.name,
    format: fixture.format,
    status: 'DRAFT',
    seedingMethod: fixture.seedingMethod,
    tableCount: fixture.tableCount,
    isTemplate: false,
    players,
    matches: [],
    result: null,
    bracketGenerated: false,
    entryFee: 0,
    greenFee: 0,
    payoutPositions: 1,
    payoutPercentages: [100],
    winnersRaceTo: 1,
    losersRaceTo: 1,
    raceShiftStartRound: null,
    winnersRaceToAfterShift: 1,
    losersRaceToAfterShift: 1,
    payouts: [],
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString()
  };
  tournament = TournamentEngine.startTournament(TournamentEngine.generateBracket(tournament));
  const trace: unknown[] = [normalizeWebTournament(tournament)];

  let steps = 0;
  while (tournament.status !== 'COMPLETED' && steps < fixture.participantCount * 8) {
    const ready = tournament.matches
      .filter(
        (match) =>
          match.entrants.length === 2 &&
          (match.state === 'READY' || match.state === 'PENDING') &&
          (match.sourceDependencies ?? []).every((dependency) =>
            (match.resolvedDependencies ?? []).includes(dependency)
          )
      )
      .sort((left, right) => left.id.localeCompare(right.id));
    expect(ready.length, `web tournament stalled after ${steps} results`).toBeGreaterThan(0);
    const match = ready[0];
    const winnerId =
      match.stage === 'FINAL'
        ? match.entrants.find((id) => tournament.players.find((player) => player.id === id)?.losses === 1)!
        : match.entrants.reduce((best, id) =>
            tournament.players.find((player) => player.id === id)!.seed <
            tournament.players.find((player) => player.id === best)!.seed
              ? id
              : best
          );
    tournament = TournamentEngine.completeMatch(tournament, match.id, winnerId, '5-3');
    trace.push(normalizeWebTournament(tournament));
    steps += 1;
  }
  expect(tournament.status).toBe('COMPLETED');
  return trace;
}

function normalizeWebTournament(tournament: Tournament): unknown {
  return {
    status: tournament.status,
    champion: tournament.result?.winnerId ?? null,
    standings: tournament.result?.standings ?? [],
    players: [...tournament.players]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((player) => ({
        id: player.id,
        seed: player.seed,
        wins: player.wins,
        losses: player.losses,
        eliminated: player.eliminated,
        status: player.status
      })),
    matches: [...tournament.matches].sort((left, right) => left.id.localeCompare(right.id)).map(normalizeWebMatch)
  };
}

function normalizeWebMatch(match: Match): unknown {
  return {
    id: match.id,
    round: match.round,
    stage: match.stage,
    state: normalizedMatchState(match),
    eligible:
      match.entrants.length === 2 &&
      (match.sourceDependencies ?? []).every((dependency) => (match.resolvedDependencies ?? []).includes(dependency)),
    entrants: match.entrants,
    winnerId: match.winnerId,
    loserId: match.loserId,
    winnerDestination: match.winnerDestination ?? null,
    loserDestination: match.loserDestination ?? null,
    sourceDependencies: match.sourceDependencies ?? [],
    resolvedDependencies: match.resolvedDependencies ?? [],
    score: match.result?.score ?? null
  };
}

function normalizedMatchState(match: Match): string {
  if (['PENDING', 'READY', 'IN_PROGRESS'].includes(match.state)) {
    return match.entrants.length === 2 &&
      (match.sourceDependencies ?? []).every((dependency) => (match.resolvedDependencies ?? []).includes(dependency))
      ? 'PLAYABLE'
      : 'WAITING';
  }
  return match.state;
}
