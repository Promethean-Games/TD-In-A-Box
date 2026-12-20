import { isSupabaseConfigured, supabase } from '@/lib/supabase';

export interface PlayerRegistrationResult {
  success: true;
  status: 'INVITED' | 'VERIFIED' | 'LINKED';
  invited: boolean;
  userId: string | null;
  email: string;
}

export async function registerTournamentPlayer(details: {
  tournamentId: string;
  playerId: string;
  displayName: string;
  email: string;
  universalProfileId?: string | null;
}): Promise<PlayerRegistrationResult> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Player registration is not configured.');
  }
  const { data, error } = await supabase.functions.invoke('player-registration', { body: details });
  if (error) {
    throw new Error(error.message || 'Unable to register the player account.');
  }
  if (!data || typeof data !== 'object' || !('success' in data) || data.success !== true) {
    throw new Error('Unable to register the player account.');
  }
  return data as PlayerRegistrationResult;
}
