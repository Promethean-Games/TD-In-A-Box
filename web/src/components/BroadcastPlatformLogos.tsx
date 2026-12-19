import { useEffect, useRef, useState } from 'react';
import { isSupabaseConfigured } from '@/lib/supabase';
import {
  listPlatformBroadcastOverlays,
  preloadPlatformBroadcastOverlays,
  subscribeToPlatformBroadcastOverlays,
  type ResolvedPlatformBroadcastOverlay
} from '@/lib/platformBroadcastOverlays';
import './BroadcastPlatformLogos.css';

export function BroadcastPlatformLogoImages({ overlays }: { overlays: ResolvedPlatformBroadcastOverlay[] }) {
  return (
    <div className="broadcast-platform-logos" aria-hidden="true">
      {overlays.filter((overlay) => overlay.enabled && overlay.assetUrl).map((overlay) => (
        <img
          key={overlay.placement_id}
          className={`broadcast-platform-logo broadcast-platform-logo--${overlay.position}`}
          src={overlay.assetUrl!}
          alt=""
        />
      ))}
    </div>
  );
}

export default function BroadcastPlatformLogos() {
  const [overlays, setOverlays] = useState<ResolvedPlatformBroadcastOverlay[]>([]);
  const overlaysRef = useRef<ResolvedPlatformBroadcastOverlay[]>([]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let active = true;
    let requestSequence = 0;
    const loadOverlays = async () => {
      const requestId = ++requestSequence;
      try {
        const incoming = await listPlatformBroadcastOverlays();
        const previous = overlaysRef.current;
        const prepared = await Promise.all(incoming.map(async (overlay) => {
          if (!overlay.enabled || !overlay.assetUrl || await preloadPlatformBroadcastOverlays([overlay])) {
            return overlay;
          }
          console.error(`Unable to load broadcast logo: ${overlay.placement_name}.`);
          const current = previous.find((entry) => entry.placement_id === overlay.placement_id);
          return current
            ? { ...overlay, asset_path: current.asset_path, assetUrl: current.assetUrl }
            : { ...overlay, assetUrl: null };
        }));
        if (!active || requestId !== requestSequence) return;
        overlaysRef.current = prepared;
        setOverlays(prepared);
      } catch (error) {
        console.error('Unable to synchronize platform broadcast overlays.', error);
      }
    };

    void loadOverlays();
    let unsubscribe = () => {};
    try {
      unsubscribe = subscribeToPlatformBroadcastOverlays(() => void loadOverlays());
    } catch (error) {
      console.error('Unable to subscribe to platform broadcast overlays.', error);
    }
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return <BroadcastPlatformLogoImages overlays={overlays} />;
}
