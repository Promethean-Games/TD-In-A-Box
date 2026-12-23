export type MatchPlayer = 0 | 1;
export type BreakFormat = 'WINNER' | 'ALTERNATE' | 'LOSER';

export interface StandalonePlayer {
  name: string;
  comment: string;
  raceTo: number;
}

export interface StandaloneMatchDetails {
  title: string;
  venue: string;
  city: string;
  state: string;
  scheduledStart: string;
  gameType: '8-Ball' | '9-Ball' | '10-Ball' | 'One Pocket' | 'Straight Pool' | 'Banks' | 'Other';
  payout: string;
  displayPayout: boolean;
  players: [StandalonePlayer, StandalonePlayer];
  breakFormat: BreakFormat;
  openingBreaker: MatchPlayer;
}

interface ScoringAction {
  scores: [number, number];
  breaker: MatchPlayer;
  breakerRevision: number;
}

export interface StandaloneScore {
  scores: [number, number];
  breaker: MatchPlayer;
  breakerRevision: number;
  winner: MatchPlayer | null;
  history: ScoringAction[];
}

export interface PublicStandaloneMatch {
  title: string;
  venue: string;
  city: string;
  state: string;
  scheduledStart: string;
  gameType: StandaloneMatchDetails['gameType'];
  players: [StandalonePlayer & { score: number }, StandalonePlayer & { score: number }];
  breaker: MatchPlayer;
  winner: MatchPlayer | null;
}

export function projectPublicStandaloneMatch(
  details: StandaloneMatchDetails,
  score: StandaloneScore
): PublicStandaloneMatch {
  return {
    title: standaloneMatchTitle(details),
    venue: details.venue,
    city: details.city,
    state: details.state,
    scheduledStart: details.scheduledStart,
    gameType: details.gameType,
    players: [
      { name: details.players[0].name, comment: details.players[0].comment, raceTo: details.players[0].raceTo, score: score.scores[0] },
      { name: details.players[1].name, comment: details.players[1].comment, raceTo: details.players[1].raceTo, score: score.scores[1] }
    ],
    breaker: score.breaker,
    winner: score.winner
  };
}

export function validateStandaloneMatch(details: StandaloneMatchDetails): string[] {
  const errors: string[] = [];
  if (!details.venue.trim()) errors.push('Venue name is required.');
  if (details.venue.length > 100) errors.push('Venue name must be at most 100 characters.');
  if (details.city.length > 100 || details.state.length > 100 ||
    [details.city.trim(), details.state.trim()].filter(Boolean).join(', ').length > 180) {
    errors.push('Location exceeds TDTV publication limits.');
  }
  if (details.payout.length > 500) errors.push('Payout must be at most 500 characters.');
  if (!details.scheduledStart || Number.isNaN(Date.parse(details.scheduledStart))) {
    errors.push('A valid date and start time are required.');
  }
  const gameTypes = ['8-Ball', '9-Ball', '10-Ball', 'One Pocket', 'Straight Pool', 'Banks', 'Other'];
  if (!gameTypes.includes(details.gameType)) errors.push('Choose a game type.');
  if (!['WINNER', 'ALTERNATE', 'LOSER'].includes(details.breakFormat)) errors.push('Choose a break format.');
  if (details.openingBreaker !== 0 && details.openingBreaker !== 1) errors.push('Choose an opening breaker.');
  if (!Array.isArray(details.players) || details.players.length !== 2) {
    errors.push('Exactly two players are required.');
    return errors;
  }
  details.players.forEach((player, index) => {
    if (!player.name.trim()) errors.push(`Player ${index + 1} name is required.`);
    if (player.name.length > 100) errors.push(`Player ${index + 1} name must be at most 100 characters.`);
    if (player.comment.length > 40) errors.push(`Player ${index + 1} comment must be at most 40 characters.`);
    if (!Number.isInteger(player.raceTo) || player.raceTo < 1 || player.raceTo > 11) {
      errors.push(`Player ${index + 1} race must be between 1 and 11.`);
    }
  });
  if (details.title.length > 120 || standaloneMatchTitle(details).length > 120 ||
    details.title.trim().toLowerCase() === 'info') {
    errors.push('Match title exceeds TDTV publication limits or is reserved.');
  }
  return errors;
}

export function standaloneMatchTitle(details: StandaloneMatchDetails): string {
  return details.title.trim() || `${details.players[0].name.trim()} vs. ${details.players[1].name.trim()}`;
}

export function createStandaloneScore(details: StandaloneMatchDetails): StandaloneScore {
  const errors = validateStandaloneMatch(details);
  if (errors.length) throw new Error(errors.join(' '));
  return { scores: [0, 0], breaker: details.openingBreaker, breakerRevision: 0, winner: null, history: [] };
}

export function pendingStandaloneWinner(
  details: StandaloneMatchDetails,
  score: StandaloneScore
): MatchPlayer | null {
  if (score.winner !== null) return null;
  if (score.scores[0] >= details.players[0].raceTo) return 0;
  if (score.scores[1] >= details.players[1].raceTo) return 1;
  return null;
}

function otherPlayer(player: MatchPlayer): MatchPlayer {
  return player === 0 ? 1 : 0;
}

export function changeStandaloneScore(
  details: StandaloneMatchDetails,
  score: StandaloneScore,
  player: MatchPlayer,
  change: 1 | -1
): StandaloneScore {
  if (player !== 0 && player !== 1) throw new Error('Invalid player.');
  if (change !== 1 && change !== -1) throw new Error('Invalid score change.');
  if (score.winner !== null) throw new Error('The winner has already been confirmed.');
  if (change === 1 && pendingStandaloneWinner(details, score) !== null) {
    throw new Error('Confirm the winner or correct the score first.');
  }
  if (score.scores[player] + change < 0) throw new Error('Scores cannot be negative.');

  const scores: [number, number] = [...score.scores];
  scores[player] += change;
  let breaker = score.breaker;
  if (change === 1) {
    if (details.breakFormat === 'WINNER') breaker = player;
    if (details.breakFormat === 'LOSER') breaker = otherPlayer(player);
    if (details.breakFormat === 'ALTERNATE') breaker = otherPlayer(score.breaker);
  }
  return {
    ...score,
    scores,
    breaker,
    history: [...score.history, {
      scores: [...score.scores],
      breaker: score.breaker,
      breakerRevision: score.breakerRevision
    }]
  };
}

export function overrideStandaloneBreaker(score: StandaloneScore, player: MatchPlayer): StandaloneScore {
  if (player !== 0 && player !== 1) throw new Error('Invalid player.');
  if (score.winner !== null) throw new Error('The winner has already been confirmed.');
  return { ...score, breaker: player, breakerRevision: score.breakerRevision + 1 };
}

export function undoStandaloneScore(score: StandaloneScore): StandaloneScore {
  if (score.winner !== null) throw new Error('The winner has already been confirmed.');
  const previous = score.history[score.history.length - 1];
  if (!previous) throw new Error('There is no scoring action to undo.');
  return {
    ...score,
    scores: [...previous.scores],
    breaker: score.breakerRevision === previous.breakerRevision ? previous.breaker : score.breaker,
    history: score.history.slice(0, -1)
  };
}

export function confirmStandaloneWinner(
  details: StandaloneMatchDetails,
  score: StandaloneScore
): StandaloneScore {
  const winner = pendingStandaloneWinner(details, score);
  if (winner === null) throw new Error('No player has reached their race target.');
  return { ...score, winner };
}
