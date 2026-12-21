import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import type { TdtvLoopSlide } from '@/lib/broadcast';

export interface LobbyConfiguration {
  slides: TdtvLoopSlide[];
  updatedAt: string;
}

export async function loadLobbyConfiguration(): Promise<LobbyConfiguration> {
  if (!isSupabaseConfigured || !supabase) throw new Error('Lobby configuration requires Supabase.');
  const { data, error } = await supabase.from('tdtv_lobby_config')
    .select('slides, updated_at').eq('id', true).single();
  if (error) throw new Error(`Unable to load lobby slides: ${error.message}`);
  if (!data || !Array.isArray(data.slides) || !data.slides.length || typeof data.updated_at !== 'string'
    || !data.slides.every((slide: unknown) =>
      slide !== null && typeof slide === 'object'
      && 'id' in slide && typeof slide.id === 'string'
      && 'title' in slide && typeof slide.title === 'string'
      && 'body' in slide && typeof slide.body === 'string')) {
    throw new Error('The lobby configuration is invalid.');
  }
  return { slides: data.slides, updatedAt: data.updated_at };
}

export async function saveLobbyConfiguration(config: LobbyConfiguration): Promise<string> {
  if (!isSupabaseConfigured || !supabase) throw new Error('Lobby configuration requires Supabase.');
  const { data, error } = await supabase.rpc('admin_save_tdtv_lobby', {
    p_slides: config.slides,
    p_expected_updated_at: config.updatedAt
  });
  if (error) throw new Error(`Unable to save lobby slides: ${error.message}`);
  if (typeof data !== 'string') throw new Error('Lobby save returned an invalid revision.');
  return data;
}

export async function isCompletedTdtvChannel(channelId: string): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  const { data, error } = await supabase.rpc('is_tdtv_channel_tournament_completed', { p_channel_id: channelId });
  if (error) throw new Error(`Unable to check tournament completion: ${error.message}`);
  if (typeof data !== 'boolean') throw new Error('The tournament completion response is invalid.');
  return data;
}
