import type { RealtimeChannel } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

export interface TdtvChatMessage {
  id: string;
  name: string;
  text: string;
  sentAt: number;
}

export const MAX_TDTV_CHAT_MESSAGES = 100;
export const MAX_TDTV_CHAT_MESSAGE_LENGTH = 300;
export const MAX_TDTV_CHAT_NAME_LENGTH = 32;

interface StoredTdtvChatMessage {
  id: string;
  display_name: string;
  body: string;
  created_at: string;
}

export function getTdtvChatChannelName(tournamentId: string): string {
  return `tdtv-comments-${tournamentId}`;
}

export function isTdtvChatMessage(value: unknown): value is TdtvChatMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<TdtvChatMessage>;
  return (
    typeof message.id === 'string' &&
    message.id.length <= 100 &&
    typeof message.name === 'string' &&
    message.name.trim().length > 0 &&
    message.name.length <= MAX_TDTV_CHAT_NAME_LENGTH &&
    typeof message.text === 'string' &&
    message.text.length > 0 &&
    message.text.length <= MAX_TDTV_CHAT_MESSAGE_LENGTH &&
    typeof message.sentAt === 'number' &&
    Number.isFinite(message.sentAt) &&
    message.sentAt > 0 &&
    message.sentAt <= Date.now() + 60_000
  );
}

function mapStoredMessage(row: StoredTdtvChatMessage): TdtvChatMessage | null {
  const message = {
    id: row.id,
    name: row.display_name,
    text: row.body,
    sentAt: new Date(row.created_at).getTime()
  };
  return isTdtvChatMessage(message) ? message : null;
}

export async function loadTdtvChat(tournamentId: string): Promise<{ messages: TdtvChatMessage[]; ended: boolean }> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase comments are not configured.');
  }

  const [comments, room] = await Promise.all([
    supabase
      .from('tdtv_comments')
      .select('id,display_name,body,created_at')
      .eq('tournament_id', tournamentId)
      .order('created_at', { ascending: false })
      .limit(MAX_TDTV_CHAT_MESSAGES),
    supabase
      .from('tdtv_comment_rooms')
      .select('closed_at')
      .eq('tournament_id', tournamentId)
      .maybeSingle()
  ]);
  if (comments.error) throw new Error(`Unable to load tournament comments: ${comments.error.message}`);
  if (room.error) throw new Error(`Unable to load tournament comment status: ${room.error.message}`);

  return {
    messages: (room.data?.closed_at ? [] : comments.data ?? [])
      .map((row) => mapStoredMessage(row as StoredTdtvChatMessage))
      .filter((message): message is TdtvChatMessage => Boolean(message))
      .reverse(),
    ended: Boolean(room.data?.closed_at)
  };
}

export async function postTdtvChatMessage(
  tournamentId: string,
  message: Pick<TdtvChatMessage, 'id' | 'name' | 'text'>
): Promise<TdtvChatMessage> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase comments are not configured.');
  }

  const { data, error } = await supabase.rpc('post_tdtv_comment', {
    p_message_id: message.id,
    p_tournament_id: tournamentId,
    p_display_name: message.name,
    p_body: message.text
  });
  if (error) throw new Error(error.message);

  const row = Array.isArray(data) ? data[0] : data;
  const stored = row as StoredTdtvChatMessage | null;
  const result = stored ? mapStoredMessage(stored) : null;
  if (!result) throw new Error('The comments service returned an invalid comment.');
  return result;
}

export async function closeTdtvChat(tournamentId: string): Promise<void> {
  if (!tournamentId) throw new Error('A tournament ID is required to close comments.');
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase comments are not configured; comments could not be closed on the server.');
  }

  const { error } = await supabase.rpc('close_tdtv_comment_room', {
    p_tournament_id: tournamentId
  });
  if (error) throw new Error(error.message);
}

export function subscribeToTdtvChat(
  tournamentId: string,
  onMessage: (message: TdtvChatMessage) => void,
  onEnded: () => void,
  onStatus: (status: string) => void
): RealtimeChannel | null {
  if (!isSupabaseConfigured || !supabase) return null;

  const channel = supabase.channel(getTdtvChatChannelName(tournamentId));
  channel
    .on('postgres_changes', {
      event: 'INSERT',
      schema: 'public',
      table: 'tdtv_comments',
      filter: `tournament_id=eq.${tournamentId}`
    }, ({ new: row }) => {
      const message = mapStoredMessage(row as StoredTdtvChatMessage);
      if (message) onMessage(message);
    })
    .on('postgres_changes', {
      event: 'INSERT',
      schema: 'public',
      table: 'tdtv_comment_rooms',
      filter: `tournament_id=eq.${tournamentId}`
    }, ({ new: row }) => {
      if (row.closed_at) onEnded();
    })
    .on('postgres_changes', {
      event: 'UPDATE',
      schema: 'public',
      table: 'tdtv_comment_rooms',
      filter: `tournament_id=eq.${tournamentId}`
    }, ({ new: row }) => {
      if (row.closed_at) onEnded();
    })
    .subscribe(onStatus);
  return channel;
}
