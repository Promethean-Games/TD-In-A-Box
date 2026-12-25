import { supabase } from '@/lib/supabase';

export interface ScheduledEvent {
  tournamentId: string;
  eventType: 'STANDARD' | 'STANDALONE_MATCH';
  title: string;
  scheduledStart: string;
  venue: string;
  location: string;
  gameType: string;
  players: [{ name: string; raceTo: number }, { name: string; raceTo: number }] | null;
  channelId: string | null;
  broadcastId: string | null;
  status: 'SCHEDULED' | 'LIVE' | 'INTERRUPTED';
}

export type ScheduleStatus = 'UPCOMING' | 'STARTING SOON' | 'AWAITING BROADCAST' | 'LIVE' | 'INTERRUPTED';

export function scheduleStatus(event: ScheduledEvent, now = Date.now()): ScheduleStatus {
  if (event.status === 'LIVE') return 'LIVE';
  if (event.status === 'INTERRUPTED') return 'INTERRUPTED';
  const difference = Date.parse(event.scheduledStart) - now;
  return difference < 0 ? 'AWAITING BROADCAST' : difference <= 15 * 60_000 ? 'STARTING SOON' : 'UPCOMING';
}

export function formatScheduledTime(date: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZoneName: 'short', timeZone
  }).format(new Date(date));
}

export async function getScheduledEvents(): Promise<ScheduledEvent[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('get_tdtv_event_schedule');
  if (error) throw new Error(`Unable to load the TDTV schedule: ${error.message}`);
  if (!Array.isArray(data)) throw new Error('The TDTV schedule returned invalid data.');
  return data.map((row): ScheduledEvent => {
    if (!row || typeof row.tournament_id !== 'string' || typeof row.title !== 'string' ||
      typeof row.scheduled_start_at !== 'string' || Number.isNaN(Date.parse(row.scheduled_start_at)) ||
      (row.event_type !== 'STANDARD' && row.event_type !== 'STANDALONE_MATCH') ||
      (row.status !== 'SCHEDULED' && row.status !== 'LIVE' && row.status !== 'INTERRUPTED') ||
      typeof row.venue !== 'string' || typeof row.location !== 'string' || typeof row.game_type !== 'string') {
      throw new Error('The TDTV schedule returned an invalid event.');
    }
    let players: ScheduledEvent['players'] = null;
    if (row.event_type === 'STANDALONE_MATCH') {
      if (!Array.isArray(row.players) || row.players.length !== 2 ||
        !row.players.every((player: unknown) => typeof player === 'object' && player !== null &&
          'name' in player && typeof player.name === 'string' &&
          'raceTo' in player && typeof player.raceTo === 'number' && Number.isInteger(player.raceTo))) {
        throw new Error('The TDTV schedule returned invalid players.');
      }
      players = [{ name: row.players[0].name, raceTo: row.players[0].raceTo },
        { name: row.players[1].name, raceTo: row.players[1].raceTo }];
    }
    return {
      tournamentId: row.tournament_id, eventType: row.event_type, title: row.title,
      scheduledStart: row.scheduled_start_at, venue: row.venue, location: row.location,
      gameType: row.game_type, players, channelId: typeof row.channel_id === 'string' ? row.channel_id : null,
      broadcastId: typeof row.broadcast_id === 'string' ? row.broadcast_id : null, status: row.status
    };
  });
}

export async function getMyEventSchedule(tournamentId: string): Promise<{ scheduledStart: string; public: boolean } | null> {
  if (!supabase) throw new Error('Supabase is required to manage a TDTV listing.');
  const { data, error } = await supabase.rpc('get_my_tdtv_event_schedule', { p_tournament_id: tournamentId });
  if (error) throw new Error(error.message);
  if (data === null) return null;
  if (typeof data.scheduledStart !== 'string' || typeof data.public !== 'boolean') {
    throw new Error('The TDTV listing returned invalid data.');
  }
  return { scheduledStart: data.scheduledStart, public: data.public };
}

export async function setEventSchedule(tournamentId: string, scheduledStart: string, isPublic: boolean): Promise<void> {
  if (!supabase) throw new Error('Supabase is required to manage a TDTV listing.');
  const { error } = await supabase.rpc('set_tdtv_event_schedule', {
    p_tournament_id: tournamentId, p_scheduled_start_at: scheduledStart, p_public: isPublic
  });
  if (error) throw new Error(error.message);
}
