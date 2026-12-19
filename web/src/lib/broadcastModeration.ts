import { supabase } from '@/lib/supabase';

const authorizedChannels = new Set<string>();

function notifyAuthorizationChanged(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event('tdiab:tdtv-directory-changed'));
  }
}

export function hasLiveBroadcastAuthorization(channelId: string): boolean {
  return authorizedChannels.has(channelId);
}

export function clearLiveBroadcastAuthorization(channelId: string): void {
  if (authorizedChannels.delete(channelId)) notifyAuthorizationChanged();
}

export async function authorizeLiveBroadcast(channelId: string, broadcastId: string, relaySessionId: string): Promise<void> {
  if (!supabase) throw new Error('Broadcast authorization requires Supabase.');
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      supabase.rpc('authorize_tdtv_live_relay_session', {
        p_channel_id: channelId, p_broadcast_id: broadcastId, p_relay_session_id: relaySessionId
      }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Broadcast authorization timed out.')), 5000);
      })
    ]);
    if (result.error || result.data !== true) {
      throw new Error('Broadcast authorization denied. Check your publication and moderation status.');
    }
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

export function markLiveBroadcastAuthorized(channelId: string): void {
  if (authorizedChannels.has(channelId)) return;
  authorizedChannels.add(channelId);
  notifyAuthorizationChanged();
}

export type ModerationAction = 'INTERRUPT' | 'TERMINATE' | 'SUSPEND_CHANNEL' | 'RESTORE_CHANNEL' | 'REVOKE_DIRECTOR' | 'RESTORE_DIRECTOR';
export interface ModeratedBroadcast {
  broadcast_id: string;
  channel_id: string;
  title: string;
  owner_id: string;
  status: string;
  channel_restriction: string | null;
  director_revoked: boolean;
  updated_at: string;
}
export interface ModerationAuditEntry {
  id: number;
  occurred_at: string;
  actor_id: string;
  director_id: string;
  channel_id: string;
  action: string;
  reason: string;
}

export async function listModeratedBroadcasts(): Promise<ModeratedBroadcast[]> {
  if (!supabase) throw new Error('Supabase is required for moderation.');
  const { data, error } = await supabase.rpc('admin_list_tdtv_moderation');
  if (error) throw new Error(error.message);
  return (data ?? []) as ModeratedBroadcast[];
}

export async function moderateBroadcast(id: string, action: ModerationAction, reason: string): Promise<void> {
  if (!supabase) throw new Error('Supabase is required for moderation.');
  const { error } = await supabase.rpc('admin_moderate_tdtv_broadcast', {
    p_broadcast_id: id, p_action: action, p_reason: reason
  });
  if (error) throw new Error(error.message);
}

export async function listModerationAudit(): Promise<ModerationAuditEntry[]> {
  if (!supabase) throw new Error('Supabase is required for moderation.');
  const { data, error } = await supabase.from('tdtv_moderation_audit')
    .select('id,occurred_at,actor_id,director_id,channel_id,action,reason')
    .order('id', { ascending: false }).limit(50);
  if (error) throw new Error(error.message);
  return (data ?? []) as ModerationAuditEntry[];
}
