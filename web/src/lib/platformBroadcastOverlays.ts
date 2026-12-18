import { supabase } from '@/lib/supabase';

export const BROADCAST_OVERLAY_BUCKET = 'platform-broadcast-overlays';
export const BROADCAST_OVERLAY_MAX_FILE_SIZE = 1024 * 1024;
export const BROADCAST_OVERLAY_MAX_DIMENSION = 2048;

export interface PlatformBroadcastOverlay {
  placement_id: 'logo-left' | 'logo-right';
  placement_name: string;
  position: 'top-left' | 'top-right';
  asset_path: string | null;
  enabled: boolean;
  updated_at: string;
  updated_by: string | null;
}

export interface ResolvedPlatformBroadcastOverlay extends PlatformBroadcastOverlay {
  assetUrl: string | null;
}

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured.');
  return supabase;
}

export function resolveOverlayAssetUrl(assetPath: string | null): string | null {
  if (!assetPath) return null;
  if (assetPath.startsWith('images/')) {
    const basePath = import.meta.env.BASE_URL || '/';
    return `${basePath}${assetPath}`;
  }

  const client = requireSupabase();
  return client.storage.from(BROADCAST_OVERLAY_BUCKET).getPublicUrl(assetPath).data.publicUrl;
}

export async function listPlatformBroadcastOverlays(): Promise<ResolvedPlatformBroadcastOverlay[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('platform_broadcast_overlays')
    .select('placement_id, placement_name, position, asset_path, enabled, updated_at, updated_by')
    .order('position');

  if (error) throw new Error(`Unable to load broadcast overlays: ${error.message}`);
  return (data ?? []).map((row) => ({
    ...row,
    assetUrl: resolveOverlayAssetUrl(row.asset_path)
  })) as ResolvedPlatformBroadcastOverlay[];
}

export async function validateBroadcastOverlayFile(file: File): Promise<void> {
  if (!['image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a transparent PNG or WebP image.');
  }
  if (file.size === 0 || file.size > BROADCAST_OVERLAY_MAX_FILE_SIZE) {
    throw new Error('Logo files must be no larger than 1 MB.');
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('The selected file is not a readable PNG or WebP image.');
  }
  const validDimensions = bitmap.width > 0 && bitmap.height > 0 &&
    bitmap.width <= BROADCAST_OVERLAY_MAX_DIMENSION &&
    bitmap.height <= BROADCAST_OVERLAY_MAX_DIMENSION;
  bitmap.close();
  if (!validDimensions) {
    throw new Error('Logo dimensions must not exceed 2048 × 2048 pixels.');
  }
}

export async function uploadBroadcastOverlay(file: File): Promise<string> {
  await validateBroadcastOverlayFile(file);
  const client = requireSupabase();
  const extension = file.type === 'image/webp' ? 'webp' : 'png';
  const assetPath = `logos/${crypto.randomUUID()}.${extension}`;
  const { error } = await client.storage
    .from(BROADCAST_OVERLAY_BUCKET)
    .upload(assetPath, file, { contentType: file.type, cacheControl: '31536000', upsert: false });

  if (error) throw new Error(`Unable to upload logo: ${error.message}`);
  return assetPath;
}

export async function updatePlatformBroadcastOverlay(
  placementId: PlatformBroadcastOverlay['placement_id'],
  changes: Pick<PlatformBroadcastOverlay, 'asset_path' | 'enabled'>,
  actorId: string
): Promise<void> {
  const client = requireSupabase();
  const { error } = await client
    .from('platform_broadcast_overlays')
    .update({ ...changes, updated_by: actorId, updated_at: new Date().toISOString() })
    .eq('placement_id', placementId);
  if (error) throw new Error(`Unable to update broadcast placement: ${error.message}`);
}

export async function removeBroadcastOverlayAsset(assetPath: string): Promise<void> {
  if (!assetPath.startsWith('logos/')) return;
  const client = requireSupabase();
  const { error } = await client.storage.from(BROADCAST_OVERLAY_BUCKET).remove([assetPath]);
  if (error) throw new Error(`Placement saved, but old logo cleanup failed: ${error.message}`);
}

export function subscribeToPlatformBroadcastOverlays(
  onChange: () => void
): () => void {
  const client = requireSupabase();
  const channel = client
    .channel('platform-broadcast-overlays')
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'platform_broadcast_overlays'
    }, onChange)
    .subscribe();

  return () => {
    void client.removeChannel(channel);
  };
}

export async function preloadPlatformBroadcastOverlays(
  overlays: ResolvedPlatformBroadcastOverlay[]
): Promise<boolean> {
  const urls = overlays.filter((overlay) => overlay.enabled && overlay.assetUrl).map((overlay) => overlay.assetUrl!);
  try {
    await Promise.all(urls.map((url) => new Promise<void>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('A broadcast logo could not be loaded.'));
      image.src = url;
      if (image.complete && image.naturalWidth > 0) resolve();
    })));
    return true;
  } catch {
    return false;
  }
}
