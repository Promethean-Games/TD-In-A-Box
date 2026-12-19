import { supabase } from '@/lib/supabase';
import { validateBroadcastOverlayFile } from '@/lib/platformBroadcastOverlays';

export interface TdBroadcastLogos {
  top_center_path: string | null;
  bottom_right_path: string | null;
}

export const EMPTY_TD_BROADCAST_LOGOS: TdBroadcastLogos = { top_center_path: null, bottom_right_path: null };
const BUCKET = 'td-broadcast-logos';

function client() {
  if (!supabase) throw new Error('Supabase is required to manage broadcast logos.');
  return supabase;
}

export function tdLogoUrl(path: string | null): string | null {
  return path ? client().storage.from(BUCKET).getPublicUrl(path).data.publicUrl : null;
}

export async function getTdLogoDefaults(ownerId: string): Promise<TdBroadcastLogos> {
  const { data, error } = await client().from('td_broadcast_logos')
    .select('top_center_path, bottom_right_path').eq('owner_id', ownerId).eq('tournament_id', '').maybeSingle();
  if (error) throw new Error(`Unable to load logo defaults: ${error.message}`);
  return data ?? { ...EMPTY_TD_BROADCAST_LOGOS };
}

export async function getOwnTournamentLogos(ownerId: string, tournamentId: string): Promise<TdBroadcastLogos> {
  const { data, error } = await client().from('td_broadcast_logos')
    .select('top_center_path, bottom_right_path').eq('owner_id', ownerId).eq('tournament_id', tournamentId).maybeSingle();
  if (error) throw new Error(`Unable to load tournament logos: ${error.message}`);
  return data ?? { ...EMPTY_TD_BROADCAST_LOGOS };
}

export async function initializeTournamentLogos(tournamentId: string): Promise<TdBroadcastLogos> {
  const { data, error } = await client().rpc('initialize_td_broadcast_logos', { p_tournament_id: tournamentId });
  if (error) throw new Error(`Unable to load tournament logos: ${error.message}`);
  if (!Array.isArray(data) || !data[0]) throw new Error('Tournament logo settings were not returned.');
  return { top_center_path: data[0].top_center_path, bottom_right_path: data[0].bottom_right_path };
}

export async function getPublishedTdLogos(broadcastId: string): Promise<TdBroadcastLogos> {
  const { data, error } = await client().rpc('get_tdtv_broadcast_logos', { p_broadcast_id: broadcastId });
  if (error) throw new Error(`Unable to load broadcast logos: ${error.message}`);
  return data?.[0] ?? { ...EMPTY_TD_BROADCAST_LOGOS };
}

export async function saveTdLogos(ownerId: string, tournamentId: string, logos: TdBroadcastLogos): Promise<void> {
  const { error } = await client().from('td_broadcast_logos').upsert({
    owner_id: ownerId, tournament_id: tournamentId, ...logos
  }, { onConflict: 'owner_id,tournament_id' });
  if (error) throw new Error(`Unable to save broadcast logos: ${error.message}`);
}

export async function uploadTdLogo(ownerId: string, file: File): Promise<string> {
  await validateBroadcastOverlayFile(file);
  const extension = file.type === 'image/webp' ? 'webp' : 'png';
  const path = `${ownerId}/${crypto.randomUUID()}.${extension}`;
  const { error } = await client().storage.from(BUCKET).upload(path, file, {
    contentType: file.type, cacheControl: '31536000', upsert: false
  });
  if (error) throw new Error(`Unable to upload logo: ${error.message}`);
  return path;
}
