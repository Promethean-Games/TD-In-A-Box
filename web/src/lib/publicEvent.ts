import { supabase } from '@/lib/supabase';
import { TDTV_PUBLIC_ORIGIN } from '@/lib/tdtvDomain';

export interface PublicEvent {
  id: string;
  eventType: 'STANDARD' | 'STANDALONE_MATCH';
  title: string;
  scheduledStart: string;
  venue: string;
  location: string;
  gameType: string;
  players: [{ name: string; comment: string; raceTo: number; score: number },
    { name: string; comment: string; raceTo: number; score: number }] | null;
  status: 'SCHEDULED' | 'LIVE' | 'ENDED';
  final: boolean;
  winner: 0 | 1 | null;
  channelId: string | null;
  broadcastId: string | null;
}

export function publicEventUrl(id: string): string {
  return `${TDTV_PUBLIC_ORIGIN}/event/${encodeURIComponent(id)}`;
}

export function promotionalEventText(event: PublicEvent): string {
  const game = [event.gameType, event.players
    ? `Race to ${event.players[0].raceTo} / ${event.players[1].raceTo}` : ''].filter(Boolean).join(' | ');
  const date = new Intl.DateTimeFormat(undefined, {
    weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
  }).format(new Date(event.scheduledStart));
  return [event.title, game, [event.venue, event.location].filter(Boolean).join(' • '), date,
    '', 'Watch on TDTV!', publicEventUrl(event.id)].filter((line, index) => line || index === 4).join('\n');
}

export async function getPublicEvent(id: string): Promise<PublicEvent | null> {
  if (!supabase) throw new Error('Public event information is unavailable.');
  const { data, error } = await supabase.rpc('get_public_tdtv_event', { p_event_id: id });
  if (error) throw new Error(`Unable to load this event: ${error.message}`);
  if (data === null) return null;
  if (typeof data !== 'object' || data.id !== id || typeof data.title !== 'string' ||
    (data.eventType !== 'STANDARD' && data.eventType !== 'STANDALONE_MATCH') ||
    (data.status !== 'SCHEDULED' && data.status !== 'LIVE' && data.status !== 'ENDED') ||
    typeof data.scheduledStart !== 'string' || Number.isNaN(Date.parse(data.scheduledStart)) ||
    typeof data.venue !== 'string' || typeof data.location !== 'string' || typeof data.gameType !== 'string' ||
    typeof data.final !== 'boolean' || (data.winner !== null && data.winner !== 0 && data.winner !== 1)) {
    throw new Error('The public event information is invalid.');
  }
  let players: PublicEvent['players'] = null;
  if (data.eventType === 'STANDALONE_MATCH') {
    if (!Array.isArray(data.players) || data.players.length !== 2 ||
      !data.players.every((player: unknown) => typeof player === 'object' && player !== null &&
        'name' in player && typeof player.name === 'string' &&
        'comment' in player && typeof player.comment === 'string' &&
        'raceTo' in player && typeof player.raceTo === 'number' && Number.isInteger(player.raceTo) &&
        'score' in player && typeof player.score === 'number' && Number.isInteger(player.score))) {
      throw new Error('The public event player information is invalid.');
    }
    const [first, second] = data.players;
    players = [
      { name: first.name, comment: first.comment, raceTo: first.raceTo, score: first.score },
      { name: second.name, comment: second.comment, raceTo: second.raceTo, score: second.score }
    ];
  }
  return { id: data.id, title: data.title, eventType: data.eventType, scheduledStart: data.scheduledStart,
    venue: data.venue, location: data.location, gameType: data.gameType, players, status: data.status,
    final: data.final, winner: data.winner, channelId: typeof data.channelId === 'string' ? data.channelId : null,
    broadcastId: typeof data.broadcastId === 'string' ? data.broadcastId : null };
}
