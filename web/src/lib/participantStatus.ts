import { supabase } from './supabase';
import { getMatchRaceTo, type Tournament } from './tournament';

export interface ParticipantStatus {
  tournamentName: string;
  venue: string | null;
  game: string | null;
  status: string;
  playerName: string;
  match: { id: string; state: string; table: string | null; opponent: string | null; round?: number; stage?: string; raceTo?: number | null } | null;
  raceSettings?: Pick<Tournament, 'format' | 'winnersRaceTo' | 'losersRaceTo' | 'raceShiftStartRound' |
    'winnersRaceToAfterShift' | 'losersRaceToAfterShift'>;
}

export function participantRaceTo(status: ParticipantStatus): number | null {
  const { match, raceSettings: settings } = status;
  if (!match || !settings || !Number.isInteger(match.round) || (match.round ?? 0) < 1 ||
    !['SINGLE_ELIMINATION', 'DOUBLE_ELIMINATION', 'CHIP_TOURNAMENT', 'MODIFIED_ELIMINATION'].includes(settings.format) ||
    ![settings.winnersRaceTo, settings.losersRaceTo, settings.winnersRaceToAfterShift, settings.losersRaceToAfterShift]
      .every((value) => Number.isInteger(value) && value >= 1 && value <= 11) ||
    !(settings.raceShiftStartRound === null || (Number.isInteger(settings.raceShiftStartRound) && settings.raceShiftStartRound > 0))) {
    return null;
  }
  return getMatchRaceTo(settings, {
    round: match.round!, stage: match.stage === 'LOSERS' ? 'LOSERS' : undefined, raceTo: match.raceTo ?? undefined
  });
}

function client() {
  if (!supabase) throw new Error('Tournament status is unavailable.');
  return supabase;
}

export async function issueParticipantLink(tournamentId: string, playerId: string): Promise<string> {
  const { data, error } = await client().rpc('issue_tournament_notification_credential', {
    p_tournament_id: tournamentId, p_player_id: playerId
  });
  if (error) throw new Error(error.message);
  if (typeof data !== 'string' || !/^[0-9a-f]{64}$/.test(data)) throw new Error('Invalid participant link response.');
  return `${window.location.origin}/participant-status#${data}`;
}

export async function getParticipantStatus(token: string): Promise<ParticipantStatus> {
  const { data, error } = await client().rpc('get_tournament_notification_status', { p_credential: token });
  if (error) throw new Error(error.message);
  if (!data || typeof data !== 'object' || typeof data.playerName !== 'string' ||
    typeof data.tournamentName !== 'string' || typeof data.status !== 'string') {
    throw new Error('Invalid tournament status response.');
  }
  return data as ParticipantStatus;
}

export async function acknowledgeParticipantStatus(token: string, matchId: string, table: string): Promise<void> {
  const { error } = await client().rpc('acknowledge_tournament_notification', {
    p_credential: token, p_match_id: matchId, p_table_number: table
  });
  if (error) throw new Error(error.message);
}

export async function listParticipantAcknowledgments(tournamentId: string): Promise<string[]> {
  const { data, error } = await client().rpc('list_tournament_notification_acknowledgments', {
    p_tournament_id: tournamentId
  });
  if (error) throw new Error(error.message);
  if (!Array.isArray(data)) throw new Error('Invalid acknowledgment response.');
  return data.map((item: { player_id?: unknown }) => item.player_id).filter((value): value is string => typeof value === 'string');
}

export type ParticipantAlertStatus = 'not_enrolled' | 'enabled' | 'queued' | 'accepted' | 'failed' | 'acknowledged';

export async function listParticipantAlertStatuses(tournamentId: string): Promise<Record<string, ParticipantAlertStatus>> {
  const { data, error } = await client().rpc('list_tournament_notification_roster', { p_tournament_id: tournamentId });
  if (error) throw new Error(error.message);
  const statuses: ParticipantAlertStatus[] = ['not_enrolled', 'enabled', 'queued', 'accepted', 'failed', 'acknowledged'];
  if (!Array.isArray(data)) throw new Error('Invalid notification status response.');
  const result: Record<string, ParticipantAlertStatus> = {};
  for (const item of data) {
    if (!item || typeof item.player_id !== 'string' || !statuses.includes(item.alert_status)) {
      throw new Error('Invalid notification status response.');
    }
    result[item.player_id] = item.alert_status;
  }
  return result;
}
