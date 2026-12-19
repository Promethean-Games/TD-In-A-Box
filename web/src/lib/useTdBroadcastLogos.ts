import { useEffect, useState } from 'react';
import { getCurrentUser } from '@/lib/auth';
import { getOwnTournamentLogos, getPublishedTdLogos, type TdBroadcastLogos } from '@/lib/tdBroadcastLogos';

export function useTdBroadcastLogos(broadcastId?: string, tournamentId?: string): TdBroadcastLogos | null {
  const ownerId = getCurrentUser().id;
  const key = broadcastId ? `broadcast:${broadcastId}` :
    tournamentId && ownerId !== 'guest-user' ? `tournament:${ownerId}:${tournamentId}` : '';
  const [result, setResult] = useState<{ key: string; logos: TdBroadcastLogos } | null>(null);

  useEffect(() => {
    let active = true;
    let requestSequence = 0;
    setResult(null);
    if (!key || (!broadcastId && !tournamentId)) return () => { active = false; };
    const load = () => {
      const requestId = ++requestSequence;
      const request = broadcastId
        ? getPublishedTdLogos(broadcastId)
        : tournamentId ? getOwnTournamentLogos(ownerId, tournamentId) : null;
      if (!request) return;
      void request.then((logos) => {
        if (active && requestId === requestSequence) setResult({ key, logos });
      }).catch((error: unknown) => {
        console.error('Unable to synchronize TD broadcast logos.', error);
      });
    };
    load();
    const timer = window.setInterval(load, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [broadcastId, key, ownerId, tournamentId]);

  return result?.key === key ? result.logos : null;
}
