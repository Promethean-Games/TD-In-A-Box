import {
  endTdtvBroadcast, goLiveTdtvBroadcast, publishTdtvBroadcast,
  type TdtvBroadcastDirectoryEntry, type TdtvBroadcastPublishInput
} from '@/lib/broadcastDirectory';
import { supabase } from '@/lib/supabase';
import {
  validateStandaloneMatch,
  standaloneMatchTitle,
  type MatchPlayer,
  type PublicStandaloneMatch,
  type StandaloneMatchDetails,
  type StandaloneScore
} from '@/lib/standaloneMatch';

export type StandaloneMatchStatus = 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED';

export interface StoredStandaloneMatch {
  tournamentId: string;
  details: StandaloneMatchDetails;
  score: StandaloneScore;
  status: StandaloneMatchStatus;
  version: number;
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string | null;
}

export interface StandaloneHistoryEntry extends StoredStandaloneMatch {
  broadcastId: string | null;
  channelId: string | null;
  broadcastStartedAt: string | null;
  broadcastEndedAt: string | null;
}

export interface PublicStandaloneRecord {
  tournamentId: string;
  data: PublicStandaloneMatch & { status: StandaloneMatchStatus };
  version: number;
}

export type StandaloneMatchCommand =
  | { action: 'EDIT'; details: StandaloneMatchDetails }
  | { action: 'SCORE'; player: MatchPlayer; delta: 1 | -1 }
  | { action: 'BREAKER'; player: MatchPlayer }
  | { action: 'UNDO' }
  | { action: 'CONFIRM_WINNER' };

export interface StandaloneBroadcastTarget {
  channelId: string;
  channelNumber: string;
  timeZone: string;
  expectedUpdatedAt?: string;
}

export function standaloneBroadcastInput(
  match: StoredStandaloneMatch, target: StandaloneBroadcastTarget, status: 'SCHEDULED' | 'LIVE'
): TdtvBroadcastPublishInput {
  if (match.status === 'COMPLETED') throw new Error('A completed match cannot start a new broadcast.');
  const { details } = match;
  const title = standaloneMatchTitle(details);
  return {
    tournamentId: match.tournamentId, channelId: target.channelId, channelNumber: target.channelNumber,
    tournamentName: title, venueName: details.venue, format: details.gameType, status,
    scheduledStart: details.scheduledStart, timeZone: target.timeZone, expectedUpdatedAt: target.expectedUpdatedAt,
    publicInfo: {
      now: title, next: '', round: 'Match',
      location: [details.city.trim(), details.state.trim()].filter(Boolean).join(', ')
    }
  };
}

export function scheduleStandaloneBroadcast(
  match: StoredStandaloneMatch, target: StandaloneBroadcastTarget
): Promise<TdtvBroadcastDirectoryEntry> {
  return publishTdtvBroadcast(standaloneBroadcastInput(match, target, 'SCHEDULED'));
}

export function goLiveStandaloneBroadcast(
  match: StoredStandaloneMatch, target: StandaloneBroadcastTarget
): Promise<TdtvBroadcastDirectoryEntry> {
  return goLiveTdtvBroadcast(standaloneBroadcastInput(match, target, 'LIVE'), { reuseStandaloneSession: true });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMatchPlayer(value: unknown): value is MatchPlayer {
  return value === 0 || value === 1;
}

function isStatus(value: unknown): value is StandaloneMatchStatus {
  return value === 'SCHEDULED' || value === 'IN_PROGRESS' || value === 'COMPLETED';
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isGameType(value: unknown): value is StandaloneMatchDetails['gameType'] {
  return value === '8-Ball' || value === '9-Ball' || value === '10-Ball' || value === 'One Pocket' ||
    value === 'Straight Pool' || value === 'Banks' || value === 'Other';
}

function readDetails(value: unknown): StandaloneMatchDetails {
  if (!isRecord(value) || typeof value.title !== 'string' || typeof value.venue !== 'string' ||
    typeof value.city !== 'string' || typeof value.state !== 'string' ||
    typeof value.scheduledStart !== 'string' || !isGameType(value.gameType) ||
    typeof value.payout !== 'string' ||
    (value.breakFormat !== 'WINNER' && value.breakFormat !== 'LOSER' && value.breakFormat !== 'ALTERNATE') ||
    !isMatchPlayer(value.openingBreaker) || !Array.isArray(value.players) || value.players.length !== 2) {
    throw new Error('The standalone match details returned by the server are invalid.');
  }
  const players = value.players.map((player: unknown) => {
    if (!isRecord(player) || typeof player.name !== 'string' || typeof player.comment !== 'string' ||
      typeof player.raceTo !== 'number') throw new Error('The standalone player returned by the server is invalid.');
    return { name: player.name, comment: player.comment, raceTo: player.raceTo };
  });
  const details: StandaloneMatchDetails = {
    title: value.title, venue: value.venue, city: value.city, state: value.state,
    scheduledStart: value.scheduledStart, gameType: value.gameType, payout: value.payout,
    displayPayout: false, breakFormat: value.breakFormat, openingBreaker: value.openingBreaker,
    players: [players[0], players[1]]
  };
  if (validateStandaloneMatch(details).length) throw new Error('The standalone match details returned by the server are invalid.');
  return details;
}

function readScores(value: unknown): [number, number] {
  if (!Array.isArray(value) || value.length !== 2 ||
    !value.every((score) => Number.isSafeInteger(score) && score >= 0)) {
    throw new Error('The standalone score returned by the server is invalid.');
  }
  return [value[0], value[1]];
}

function readScore(value: unknown): StandaloneScore {
  if (!isRecord(value) || !isMatchPlayer(value.breaker) ||
    !Number.isSafeInteger(value.breakerRevision) || Number(value.breakerRevision) < 0 ||
    !(value.winner === null || isMatchPlayer(value.winner)) || !Array.isArray(value.history)) {
    throw new Error('The standalone score returned by the server is invalid.');
  }
  const history = value.history.map((entry: unknown) => {
    if (!isRecord(entry) || !isMatchPlayer(entry.breaker) ||
      !Number.isSafeInteger(entry.breakerRevision) || typeof entry.breakerRevision !== 'number' || entry.breakerRevision < 0) {
      throw new Error('The standalone score history returned by the server is invalid.');
    }
    return { scores: readScores(entry.scores), breaker: entry.breaker, breakerRevision: entry.breakerRevision };
  });
  if (typeof value.breakerRevision !== 'number') throw new Error('The standalone score revision is invalid.');
  return {
    scores: readScores(value.scores), breaker: value.breaker, breakerRevision: value.breakerRevision,
    winner: value.winner, history
  };
}

function readStoredMatch(value: unknown): StoredStandaloneMatch {
  if (!isRecord(value) || typeof value.tournamentId !== 'string' || !isStatus(value.status) ||
    typeof value.version !== 'number' || !Number.isSafeInteger(value.version) || value.version < 1 ||
    (value.createdAt !== undefined && typeof value.createdAt !== 'string') ||
    (value.updatedAt !== undefined && typeof value.updatedAt !== 'string') ||
    (value.completedAt !== undefined && value.completedAt !== null && typeof value.completedAt !== 'string')) {
    throw new Error('The standalone match returned by the server is invalid.');
  }
  return {
    tournamentId: value.tournamentId, details: readDetails(value.details), score: readScore(value.score),
    status: value.status, version: value.version, createdAt: value.createdAt,
    updatedAt: value.updatedAt, completedAt: value.completedAt
  };
}

function readPublicRecord(value: unknown): PublicStandaloneRecord {
  if (!isRecord(value) || typeof value.tournamentId !== 'string' ||
    typeof value.version !== 'number' || !Number.isSafeInteger(value.version) || value.version < 1 ||
    !isRecord(value.data)) throw new Error('The public match returned by the server is invalid.');
  const data = value.data;
  if (typeof data.title !== 'string' || typeof data.venue !== 'string' || typeof data.city !== 'string' ||
    typeof data.state !== 'string' || typeof data.scheduledStart !== 'string' || !isGameType(data.gameType) ||
    !isMatchPlayer(data.breaker) || !(data.winner === null || isMatchPlayer(data.winner)) || !isStatus(data.status) ||
    !Array.isArray(data.players) || data.players.length !== 2) {
    throw new Error('The public match returned by the server is invalid.');
  }
  const players = data.players.map((player: unknown) => {
    if (!isRecord(player) || typeof player.name !== 'string' || typeof player.comment !== 'string' ||
      typeof player.raceTo !== 'number' || !Number.isInteger(player.raceTo) || player.raceTo < 1 || player.raceTo > 11 ||
      typeof player.score !== 'number' || !Number.isSafeInteger(player.score) || player.score < 0 || player.score > player.raceTo) {
      throw new Error('The public match player returned by the server is invalid.');
    }
    return { name: player.name, comment: player.comment, raceTo: player.raceTo, score: player.score };
  });
  return {
    tournamentId: value.tournamentId, version: value.version,
    data: {
      title: data.title, venue: data.venue, city: data.city, state: data.state,
      scheduledStart: data.scheduledStart, gameType: data.gameType, players: [players[0], players[1]],
      breaker: data.breaker, winner: data.winner, status: data.status
    }
  };
}

async function callRpc(name: string, args?: Record<string, unknown>): Promise<unknown> {
  if (!supabase) throw new Error('Supabase is required for standalone matches.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(`Unable to ${name.replace(/_/g, ' ')}: ${error.message}`);
  return data;
}

export async function createStandaloneMatch(
  tournamentId: string, requestId: string, details: StandaloneMatchDetails
): Promise<StoredStandaloneMatch> {
  const errors = validateStandaloneMatch(details);
  if (errors.length) throw new Error(errors.join(' '));
  return readStoredMatch(await callRpc('create_standalone_match', {
    p_tournament_id: tournamentId, p_request_id: requestId, p_details: details
  }));
}

export async function getStandaloneMatch(tournamentId: string): Promise<StoredStandaloneMatch> {
  return readStoredMatch(await callRpc('get_standalone_match', { p_tournament_id: tournamentId }));
}

export async function getOpenStandaloneMatches(): Promise<StoredStandaloneMatch[]> {
  const data = await callRpc('get_my_open_standalone_matches');
  if (!Array.isArray(data)) throw new Error('The standalone match list returned by the server is invalid.');
  return data.map(readStoredMatch);
}

export async function mutateStandaloneMatch(
  tournamentId: string, requestId: string, expectedVersion: number, command: StandaloneMatchCommand
): Promise<StoredStandaloneMatch> {
  if (command.action === 'EDIT') {
    const errors = validateStandaloneMatch(command.details);
    if (errors.length) throw new Error(errors.join(' '));
  }
  return readStoredMatch(await callRpc('mutate_standalone_match', {
    p_tournament_id: tournamentId, p_request_id: requestId, p_expected_version: expectedVersion, p_command: command
  }));
}

export async function getStandaloneMatchHistory(): Promise<StandaloneHistoryEntry[]> {
  const data = await callRpc('get_standalone_match_history');
  if (!Array.isArray(data)) throw new Error('The standalone match history returned by the server is invalid.');
  return data.map((entry: unknown) => {
    if (!isRecord(entry)) throw new Error('The standalone match history returned by the server is invalid.');
    if (!isStringOrNull(entry.broadcastId) || !isStringOrNull(entry.channelId) ||
      !isStringOrNull(entry.broadcastStartedAt) || !isStringOrNull(entry.broadcastEndedAt)) {
      throw new Error('The standalone match history broadcast data is invalid.');
    }
    return {
      ...readStoredMatch(entry),
      broadcastId: entry.broadcastId, channelId: entry.channelId,
      broadcastStartedAt: entry.broadcastStartedAt, broadcastEndedAt: entry.broadcastEndedAt
    };
  });
}

export async function getPublicStandaloneMatch(broadcastId: string): Promise<PublicStandaloneRecord | null> {
  const data = await callRpc('get_public_standalone_match', { p_broadcast_id: broadcastId });
  return data === null ? null : readPublicRecord(data);
}

export function endStandaloneBroadcast(channelId: string, broadcastId: string): Promise<TdtvBroadcastDirectoryEntry> {
  return endTdtvBroadcast(channelId, broadcastId);
}

let standaloneSubscriptionSequence = 0;

export function subscribeToPublicStandaloneMatch(
  tournamentId: string,
  onChange: (record: PublicStandaloneRecord) => void,
  onError: (message: string) => void,
  onSubscribed?: () => void
): () => void {
  if (!supabase) throw new Error('Supabase is required for standalone match updates.');
  const client = supabase;
  const channel = client.channel(`standalone-match-${tournamentId}-${++standaloneSubscriptionSequence}`)
    .on('postgres_changes', {
      event: '*', schema: 'public', table: 'standalone_match_public', filter: `tournament_id=eq.${tournamentId}`
    }, (payload) => {
      if (payload.eventType === 'DELETE') return;
      try {
        const row = payload.new;
        onChange(readPublicRecord({ tournamentId: row.tournament_id, data: row.data, version: row.version }));
      } catch (error) {
        onError(error instanceof Error ? error.message : 'Invalid standalone match update.');
      }
    }).subscribe((status, error) => {
      if (status === 'SUBSCRIBED') onSubscribed?.();
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        onError(error?.message ?? 'Unable to subscribe to standalone match updates.');
      }
    });
  return () => { void client.removeChannel(channel); };
}
