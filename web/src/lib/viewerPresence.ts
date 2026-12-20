import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

const REFRESH_MS = 20_000;

export interface AdminViewer {
  broadcast_id: string;
  channel_number: string;
  title: string;
  user_id: string | null;
  display_name: string;
  email: string | null;
}

export async function listAdminViewers(): Promise<AdminViewer[]> {
  if (!supabase) throw new Error('Supabase is required to load viewer presence.');
  const { data, error } = await supabase.rpc('admin_tdtv_viewers');
  if (error) throw new Error(`Unable to load current viewers: ${error.message}`);
  if (!Array.isArray(data)) throw new Error('Invalid viewer presence response.');
  return data as AdminViewer[];
}

export function useReportViewerPresence(broadcastId: string | undefined, relaySessionId: string | undefined, watching: boolean): void {
  useEffect(() => {
    if (!supabase || !broadcastId || !relaySessionId || !watching) return;
    const client = supabase;
    const sessionId = crypto.randomUUID();
    let active = true;
    let pending = Promise.resolve();
    const report = (isWatching: boolean) => {
      pending = pending.then(async () => {
        if (isWatching && !active) return;
        const { error } = await client.rpc('report_tdtv_viewer_presence', {
          p_session_id: sessionId,
          p_broadcast_id: broadcastId,
          p_relay_session_id: relaySessionId,
          p_watching: isWatching
        });
        if (error) console.error('Unable to update viewer presence:', error.message);
      }).catch((error: unknown) => {
        console.error('Unable to update viewer presence:', error);
      });
    };
    report(true);
    const timer = window.setInterval(() => report(true), REFRESH_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
      report(false);
    };
  }, [broadcastId, relaySessionId, watching]);
}

export function useBroadcastViewerCount(broadcastId: string | undefined): { count: number | null; error: string } {
  const [result, setResult] = useState<{ broadcastId: string; count: number | null; error: string } | null>(null);
  useEffect(() => {
    if (!broadcastId) return;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        if (!supabase) throw new Error('Supabase is required to load viewer counts.');
        const { data, error } = await supabase.rpc('tdtv_broadcast_viewer_count', { p_broadcast_id: broadcastId });
        if (error) throw new Error(error.message);
        if (typeof data !== 'number') throw new Error('Invalid viewer count response.');
        if (active) setResult({ broadcastId, count: data, error: '' });
      } catch (error) {
        if (active) setResult({ broadcastId, count: null, error: error instanceof Error ? error.message : 'Unable to load viewer count.' });
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, REFRESH_MS);
    return () => { active = false; window.clearInterval(timer); };
  }, [broadcastId]);
  return result && result.broadcastId === broadcastId ? result : { count: null, error: '' };
}
