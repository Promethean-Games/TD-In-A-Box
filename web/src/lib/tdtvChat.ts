import { isSupabaseConfigured, supabase } from '@/lib/supabase';

export function getTdtvChatChannelName(tournamentId: string): string {
  return `tdtv-comments-${tournamentId}`;
}

export async function notifyTdtvChatEnded(tournamentId: string): Promise<void> {
  if (!tournamentId || !isSupabaseConfigured || !supabase) return;

  const channel = supabase.channel(getTdtvChatChannelName(tournamentId), {
    config: { broadcast: { ack: true } }
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        reject(new Error('Timed out connecting to the tournament comments channel.'));
      }, 7000);
      channel.subscribe((status, error) => {
        if (status === 'SUBSCRIBED') {
          window.clearTimeout(timeout);
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || error) {
          window.clearTimeout(timeout);
          reject(error ?? new Error('Unable to connect to the tournament comments channel.'));
        }
      });
    });

    const result = await channel.send({
      type: 'broadcast',
      event: 'ended',
      payload: { tournamentId, endedAt: Date.now() }
    });
    if (result !== 'ok') {
      throw new Error('Unable to notify viewers that tournament comments have ended.');
    }
  } finally {
    await supabase.removeChannel(channel);
  }
}
