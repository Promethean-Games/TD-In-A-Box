import { supabase } from '@/lib/supabase';

export type PlacementId = 'TDTV-03' | 'TDTV-05' | 'TDTV-06' | 'TDTV-08';
export interface VenuePlacement {
  placement_id: PlacementId;
  desktop_path: string | null;
  mobile_path: string | null;
  destination_url: string | null;
  alt_text: string;
  enabled?: boolean;
  admin_disabled?: boolean;
}
export interface VenueBranding {
  branding: { display_name: string; logo_path: string | null; website_url: string | null } | null;
  placements: VenuePlacement[];
}
export interface AdvertisingVenue { venue_id: string; name: string }

export const PLACEMENTS: { id: PlacementId; name: string; dimensions: string }[] = [
  { id: 'TDTV-03', name: 'Under video', dimensions: '970 × 90 desktop; 320 × 50 mobile' },
  { id: 'TDTV-05', name: 'Above video', dimensions: '970 × 90 desktop; 320 × 50 mobile' },
  { id: 'TDTV-06', name: 'Below schedule', dimensions: '300 × 250 desktop; 250 × 250 narrow screens' },
  { id: 'TDTV-08', name: 'Below comments', dimensions: '970 × 90 desktop; 320 × 50 mobile' }
];
const BUCKET = 'venue-advertising-validated';

function client() {
  if (!supabase) throw new Error('Supabase is required for venue advertising.');
  return supabase;
}
async function rpc(name: string, args?: Record<string, unknown>) {
  const { data, error } = await client().rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}
export function venueAssetUrl(path: string | null | undefined): string | null {
  return path && supabase ? supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl : null;
}
export async function publishedVenueAdvertising(broadcastId: string): Promise<VenueBranding | null> {
  return await rpc('get_tdtv_venue_advertising', { p_broadcast_id: broadcastId }) as VenueBranding | null;
}
export async function listAdvertisingVenues(): Promise<AdvertisingVenue[]> {
  return await rpc('list_my_advertising_venues') as AdvertisingVenue[];
}
export async function getAdvertisingSettings(venueId: string): Promise<VenueBranding> {
  return await rpc('get_venue_advertising_settings', { p_venue_id: venueId }) as VenueBranding;
}
export async function saveBranding(venueId: string, name: string, logo: string | null, website: string | null) {
  await rpc('save_venue_advertising_branding', { p_venue_id: venueId, p_name: name, p_logo_path: logo, p_website: website });
}
export async function savePlacement(venueId: string, placement: VenuePlacement) {
  await rpc('save_venue_advertising_placement', {
    p_venue_id: venueId, p_placement_id: placement.placement_id, p_desktop: placement.desktop_path,
    p_mobile: placement.mobile_path, p_destination: placement.destination_url, p_alt: placement.alt_text,
    p_enabled: Boolean(placement.enabled)
  });
}
export async function assignAdvertisingEvent(venueId: string, tournamentId: string) {
  await rpc('assign_venue_advertising_event', { p_venue_id: venueId, p_tournament_id: tournamentId });
}
export async function listAdminAdvertising(): Promise<Array<AdvertisingVenue & { settings: VenueBranding }>> {
  return await rpc('admin_list_venue_advertising') as Array<AdvertisingVenue & { settings: VenueBranding }>;
}
export async function moderateAdvertising(venueId: string, placement: PlacementId, disabled: boolean) {
  await rpc('admin_disable_venue_advertising', { p_venue_id: venueId, p_placement_id: placement, p_disabled: disabled });
}
export function validateHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}
export async function uploadVenueAsset(
  venueId: string, file: File, purpose: PlacementId | 'LOGO', variant: 'logo' | 'desktop' | 'mobile'
): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPG or WebP image.');
  if (!file.size || file.size > 2 * 1024 * 1024) throw new Error('Images must be at most 2 MB.');
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('The image could not be decoded.'); }
  const size = `${bitmap.width}x${bitmap.height}`;
  const valid = purpose === 'LOGO'
    ? variant === 'logo' && bitmap.width > 0 && bitmap.height > 0 && bitmap.width <= 2048 && bitmap.height <= 2048
    : variant !== 'logo' && (purpose === 'TDTV-06'
      ? ['300x250', '250x250', '336x280'].includes(size)
      : (variant === 'desktop' ? ['970x90', '728x90', '468x60'] : ['320x50', '290x50', '320x100']).includes(size));
  bitmap.close();
  if (!valid) throw new Error('Image dimensions do not match this placement.');
  const form = new FormData();
  form.set('venue_id', venueId);
  form.set('purpose', purpose);
  form.set('variant', variant);
  form.set('file', file);
  const { data, error } = await client().functions.invoke('venue-advertising-upload', { body: form });
  if (error) throw new Error(`Unable to upload image: ${error.message}`);
  if (!data || typeof data.path !== 'string' || !data.path.startsWith(`${venueId}/`)) {
    throw new Error('The image service returned an invalid response.');
  }
  return data.path;
}
