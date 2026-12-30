import { supabase } from '@/lib/supabase';

export interface PublicBracketPlayer {
  id: string;
  displayName: string;
}

export interface PublicBracketMatch {
  id: string;
  stage: 'SINGLE' | 'WINNERS' | 'LOSERS' | 'FINAL' | 'RESET_FINAL';
  round: number;
  slot: number;
  entrants: string[];
  winnerId: string | null;
  state: 'PENDING' | 'READY' | 'IN_PROGRESS' | 'COMPLETE' | 'BYE';
  score: string | null;
  raceTo?: number;
}

export interface PublicBracket {
  name: string;
  bracketGenerated: boolean;
  players: PublicBracketPlayer[];
  matches: PublicBracketMatch[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function loadTdtvBracket(broadcastId: string): Promise<PublicBracket | null> {
  if (!supabase) throw new Error('Tournament bracket service is unavailable.');
  const { data, error } = await supabase.rpc('get_tdtv_public_bracket', { p_broadcast_id: broadcastId });
  if (error) throw new Error(`Unable to load the tournament bracket: ${error.message}`);
  if (data === null) return null;
  if (!isRecord(data) || typeof data.name !== 'string' ||
      typeof data.bracketGenerated !== 'boolean' || !Array.isArray(data.players) || !Array.isArray(data.matches)) {
    throw new Error('The tournament bracket response is invalid.');
  }
  const players = data.players.map((player: unknown): PublicBracketPlayer => {
    if (!isRecord(player) || typeof player.id !== 'string' || typeof player.displayName !== 'string') {
      throw new Error('The tournament bracket contains an invalid player.');
    }
    return { id: player.id, displayName: player.displayName };
  });
  const matches = data.matches.map((match: unknown): PublicBracketMatch => {
    if (!isRecord(match) || typeof match.id !== 'string' ||
        !Number.isInteger(match.round) || !Number.isInteger(match.slot) ||
        !Array.isArray(match.entrants) || !match.entrants.every((id: unknown) => typeof id === 'string') ||
        !(match.winnerId === null || typeof match.winnerId === 'string') ||
        !(match.score === null || typeof match.score === 'string') ||
        !['PENDING', 'READY', 'IN_PROGRESS', 'COMPLETE', 'BYE'].includes(String(match.state)) ||
        !(match.stage === null || ['SINGLE', 'WINNERS', 'LOSERS', 'FINAL', 'RESET_FINAL'].includes(String(match.stage)))) {
      throw new Error('The tournament bracket contains an invalid match.');
    }
    return {
      id: match.id,
      stage: (match.stage ?? 'SINGLE') as PublicBracketMatch['stage'],
      round: match.round as number,
      slot: match.slot as number,
      entrants: match.entrants,
      winnerId: match.winnerId,
      state: match.state as PublicBracketMatch['state'],
      score: match.score,
      ...(Number.isInteger(match.raceTo) ? { raceTo: match.raceTo as number } : {})
    };
  });
  return { name: data.name, bracketGenerated: data.bracketGenerated, players, matches };
}
