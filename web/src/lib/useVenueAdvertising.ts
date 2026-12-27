import { useEffect, useRef, useState } from 'react';
import { isSupabaseConfigured } from '@/lib/supabase';
import { publishedVenueAdvertising, type VenueBranding } from '@/lib/venueAdvertising';

export function useVenueAdvertising(key?: string): VenueBranding | null {
  const selection = useRef<{ key: string | undefined; generation: number }>({ key: undefined, generation: 0 });
  if (selection.current.key !== key) {
    selection.current = { key, generation: selection.current.generation + 1 };
  }
  const generation = selection.current.generation;
  const [result, setResult] = useState<{ key: string; generation: number; value: VenueBranding | null } | null>(null);
  useEffect(() => {
    if (!key || !isSupabaseConfigured) return;
    let active = true;
    let sequence = 0;
    const refresh = () => {
      const request = ++sequence;
      void publishedVenueAdvertising(key).then((value) => {
        if (active && request === sequence) setResult({ key, generation, value });
      }).catch((error: unknown) => {
        console.error('Unable to load venue advertising.', error);
        if (active && request === sequence) setResult({ key, generation, value: null });
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 45000);
    return () => { active = false; window.clearInterval(timer); };
  }, [key, generation]);
  return key && result?.key === key && result.generation === generation ? result.value : null;
}
