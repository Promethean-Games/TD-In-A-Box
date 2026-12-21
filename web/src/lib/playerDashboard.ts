import { supabase } from '@/lib/supabase';

export interface PlayerWatchHistory {
  broadcast_id: string;
  channel_id: string;
  title: string;
  last_watched_at: string;
  is_live: boolean;
}

export interface PlayerTournamentHistory {
  tournament_id: string;
  tournament_name: string;
  status: string;
  player_name: string;
  wins: number;
  losses: number;
  updated_at: string;
}

export async function getPlayerWatchHistory(): Promise<PlayerWatchHistory[]> {
  if (!supabase) throw new Error('Player history requires Supabase.');
  const { data, error } = await supabase.rpc('get_my_player_watch_history');
  if (error) throw new Error(`Unable to load recently watched streams: ${error.message}`);
  if (!Array.isArray(data)) throw new Error('Invalid watch history response.');
  return data as PlayerWatchHistory[];
}

export async function getPlayerTournamentHistory(): Promise<PlayerTournamentHistory[]> {
  if (!supabase) throw new Error('Tournament history requires Supabase.');
  const { data, error } = await supabase.rpc('get_my_player_tournament_history');
  if (error) throw new Error(`Unable to load tournament history: ${error.message}`);
  if (!Array.isArray(data)) throw new Error('Invalid tournament history response.');
  return data as PlayerTournamentHistory[];
}

export async function clearPlayerWatchHistory(): Promise<void> {
  if (!supabase) throw new Error('Player history requires Supabase.');
  const { error } = await supabase.rpc('clear_my_player_watch_history');
  if (error) throw new Error(`Unable to clear watch history: ${error.message}`);
}

export async function requestPlayerEmailChange(email: string): Promise<void> {
  if (!supabase) throw new Error('Player sign-in is not configured.');
  const { data, error } = await supabase.auth.updateUser(
    { email: email.trim() },
    { emailRedirectTo: `${window.location.origin}/#/account` }
  );
  if (error) throw new Error(`Unable to change email: ${error.message}`);
  if (!data.user) throw new Error('Email change did not return an authenticated user.');
}
