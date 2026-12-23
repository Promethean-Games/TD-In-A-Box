import { useEffect, useState } from 'react';
import { getPublicStandaloneMatch, subscribeToPublicStandaloneMatch, type PublicStandaloneRecord } from '@/lib/standaloneMatchApi';

interface MatchState {
  broadcastId: string;
  record: PublicStandaloneRecord | null;
  error: string;
}

export function usePublicStandaloneMatch(broadcastId?: string): { record: PublicStandaloneRecord | null; error: string } {
  const [state, setState] = useState<MatchState>({ broadcastId: '', record: null, error: '' });
  useEffect(() => {
    if (!broadcastId) return;
    let active = true;
    let latest: PublicStandaloneRecord | null = null;
    let unsubscribe: (() => void) | null = null;
    let subscribedTournament = '';
    let request = 0;
    const accept = (record: PublicStandaloneRecord) => {
      if (!active || (latest && record.tournamentId === latest.tournamentId && record.version < latest.version)) return;
      latest = record;
      setState({ broadcastId, record, error: '' });
    };
    const refresh = async () => {
      const currentRequest = ++request;
      try {
        const record = await getPublicStandaloneMatch(broadcastId);
        if (!active || currentRequest !== request) return;
        if (!record) {
          latest = null;
          unsubscribe?.();
          unsubscribe = null;
          subscribedTournament = '';
          setState({ broadcastId, record: null, error: '' });
          return;
        }
        accept(record);
        if (subscribedTournament !== record.tournamentId) {
          unsubscribe?.();
          subscribedTournament = record.tournamentId;
          try {
            unsubscribe = subscribeToPublicStandaloneMatch(record.tournamentId, accept, (error) => {
              if (active) setState((previous) => previous.broadcastId === broadcastId ? { ...previous, error } : previous);
            }, () => { void refresh(); });
          } catch (reason) {
            subscribedTournament = '';
            throw reason;
          }
        }
      } catch (reason) {
        if (active && currentRequest === request) {
          const error = reason instanceof Error ? reason.message : 'Unable to load match scores.';
          setState((previous) => ({ broadcastId, record: previous.broadcastId === broadcastId ? previous.record : null, error }));
        }
      }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 30_000);
    const online = () => { void refresh(); };
    window.addEventListener('online', online);
    return () => {
      active = false;
      unsubscribe?.();
      window.clearInterval(timer);
      window.removeEventListener('online', online);
    };
  }, [broadcastId]);
  return state.broadcastId === broadcastId ? { record: state.record, error: state.error } : { record: null, error: '' };
}
