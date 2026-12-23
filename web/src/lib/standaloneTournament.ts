import { v4 as uuid } from 'uuid';
import { standaloneMatchTitle, validateStandaloneMatch, type StandaloneMatchDetails } from './standaloneMatch';
import { normalizeTournament, TournamentEngine, type Tournament } from './tournament';

export function prepareStandaloneTournament(
  tournamentId: string,
  details: StandaloneMatchDetails
): Tournament {
  const errors = validateStandaloneMatch(details);
  if (errors.length) throw new Error(errors.join(' '));
  const gameFormat = details.gameType === '8-Ball' ? '8 Ball'
    : details.gameType === '9-Ball' ? '9 Ball'
      : details.gameType === '10-Ball' ? '10 Ball' : undefined;
  const tournament = normalizeTournament({
    id: tournamentId,
    name: standaloneMatchTitle(details),
    eventType: 'STANDALONE_MATCH',
    format: 'SINGLE_ELIMINATION',
    gameFormat,
    status: 'DRAFT',
    seedingMethod: 'ENTERED',
    tableCount: 1,
    isTemplate: false,
    bracketGenerated: false,
    entryFee: 0,
    greenFee: 0,
    payoutPositions: 1,
    payoutPercentages: [100],
    venueName: details.venue,
    city: details.city,
    state: details.state,
    date: details.scheduledStart,
    players: details.players.map((player, index) => ({
      id: uuid(),
      displayName: player.name.trim(),
      entryOrder: index + 1,
      seed: index + 1,
      status: 'REGISTERED',
      wins: 0,
      losses: 0,
      eliminated: false,
      identityMode: 'LOCAL_ONLY',
      universalProfileId: null
    })),
    matches: []
  });
  if (!tournament || !tournamentId) throw new Error('Unable to prepare standalone tournament.');
  return TournamentEngine.prepareBracket(tournament);
}
