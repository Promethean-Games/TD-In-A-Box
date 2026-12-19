import type { RealtimeChannel } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { broadcastHostSession } from '@/lib/broadcastHostSession';

export type TdtvBroadcastState =
  | 'SCHEDULED'
  | 'STANDBY'
  | 'LIVE'
  | 'INTERRUPTED'
  | 'ENDED'
  | 'CANCELLED';

export interface TdtvBroadcastDirectoryEntry {
  broadcastId: string;
  tournamentId: string;
  channelId: string;
  channelNumber: string;
  tournamentName: string;
  venueName: string;
  format: string;
  scheduledStart: string | null;
  timeZone: string;
  status: TdtvBroadcastState;
  publicInfo: Record<string, string>;
  updatedAt: string;
  heartbeatAt: string | null;
}

export interface TdtvBroadcastPublishInput {
  tournamentId: string;
  channelId: string;
  channelNumber: string;
  tournamentName: string;
  venueName: string;
  format: string;
  scheduledStart: string | null;
  timeZone: string;
  status: TdtvBroadcastState;
  publicInfo: Record<string, string>;
  expectedUpdatedAt?: string;
}

const DIRECTORY_CHANGED_EVENT = 'tdiab:tdtv-directory-changed';
const HEARTBEAT_INTERVAL_MS = 30_000;
const REFRESH_INTERVAL_MS = 45_000;
let directory = new Map<string, TdtvBroadcastDirectoryEntry>();
let ownedDirectory = new Map<string, TdtvBroadcastDirectoryEntry>();
let directoryChannel: RealtimeChannel | null = null;
let refreshTimer: number | null = null;
let heartbeatTimer: number | null = null;
let directorySyncUsers = 0;
const heartbeatChannelIds = new Set<string>();

interface DatabaseBroadcastRow {
  broadcast_id?: string;
  tournament_id?: string;
  channel_id: string;
  channel_number?: string | number;
  title: string;
  venue_name?: string | null;
  format?: string;
  scheduled_start_at?: string | null;
  time_zone?: string;
  status: TdtvBroadcastState;
  public_info?: Record<string, unknown> | null;
  updated_at: string;
  heartbeat_at?: string | null;
}

function mapBroadcastRow(row: DatabaseBroadcastRow): TdtvBroadcastDirectoryEntry {
  const publicInfo = Object.fromEntries(
    Object.entries(row.public_info ?? {})
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  );
  return {
    broadcastId: row.broadcast_id ?? row.channel_id,
    tournamentId: row.tournament_id ?? row.channel_id,
    channelId: row.channel_id,
    channelNumber: String(row.channel_number ?? '00'),
    tournamentName: row.title,
    venueName: row.venue_name ?? '',
    format: row.format ?? 'Tournament',
    scheduledStart: row.scheduled_start_at ?? null,
    timeZone: row.time_zone ?? 'UTC',
    status: row.status,
    publicInfo,
    updatedAt: row.updated_at,
    heartbeatAt: row.heartbeat_at ?? null
  };
}

function emitDirectoryChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(DIRECTORY_CHANGED_EVENT));
  }
}

function replaceDirectory(entries: TdtvBroadcastDirectoryEntry[]): void {
  directory = new Map(entries.map((entry) => [entry.channelId, entry]));
  emitDirectoryChanged();
}

export function getTdtvBroadcastDirectory(): TdtvBroadcastDirectoryEntry[] {
  return Array.from(directory.values()).sort((left, right) => {
    const rank = (status: TdtvBroadcastState) =>
      status === 'LIVE' ? 0 : status === 'INTERRUPTED' ? 1 : status === 'STANDBY' ? 2 : 3;
    const statusRank = rank(left.status) - rank(right.status);
    if (statusRank !== 0) return statusRank;
    return (left.scheduledStart ?? '').localeCompare(right.scheduledStart ?? '');
  });
}

export function getTdtvBroadcastByChannelId(channelId?: string | null): TdtvBroadcastDirectoryEntry | null {
  return channelId ? directory.get(channelId) ?? null : null;
}

export function getOwnedTdtvBroadcastByTournamentId(tournamentId?: string | null): TdtvBroadcastDirectoryEntry | null {
  if (!tournamentId) return null;
  return Array.from(ownedDirectory.values()).find((entry) => entry.tournamentId === tournamentId) ?? null;
}

export function clearOwnedTdtvBroadcasts(): void {
  if (broadcastHostSession.relay) {
    void broadcastHostSession.relay.stop();
    broadcastHostSession.relay = null;
  }
  ownedDirectory = new Map();
  Array.from(heartbeatChannelIds).forEach((channelId) => {
    setTdtvBroadcastHeartbeatChannel(channelId, false);
  });
  emitDirectoryChanged();
}

export async function refreshTdtvBroadcastDirectory(): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  const { data, error } = await supabase.rpc('get_tdtv_broadcast_directory');
  if (error) throw new Error(`Unable to load the TDTV broadcast directory: ${error.message}`);
  const rows = Array.isArray(data) ? data as DatabaseBroadcastRow[] : [];
  replaceDirectory(rows.map(mapBroadcastRow));
}

export async function refreshOwnedTdtvBroadcasts(): Promise<TdtvBroadcastDirectoryEntry[]> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase authentication is required to manage a TDTV publication.');
  }
  const { data, error } = await supabase.rpc('get_my_tdtv_broadcasts');
  if (error) throw new Error(`Unable to load your TDTV publications: ${error.message}`);
  const rows = Array.isArray(data) ? data as DatabaseBroadcastRow[] : [];
  const owned = rows.map(mapBroadcastRow);
  ownedDirectory = new Map(
    [...owned]
      .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt))
      .map((entry) => [entry.channelId, entry])
  );
  emitDirectoryChanged();
  return owned;
}

export async function publishTdtvBroadcast(input: TdtvBroadcastPublishInput): Promise<TdtvBroadcastDirectoryEntry> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is required to publish a broadcast to TDTV.');
  }
  const { data, error } = await supabase.rpc('publish_tdtv_broadcast', {
    p_payload: {
      tournament_id: input.tournamentId,
      channel_id: input.channelId,
      channel_number: input.channelNumber,
      title: input.tournamentName,
      venue_name: input.venueName,
      format: input.format,
      scheduled_start_at: input.scheduledStart,
      time_zone: input.timeZone,
      public_info: input.publicInfo,
      ...(input.expectedUpdatedAt ? { expected_updated_at: input.expectedUpdatedAt } : {})
    }
  });
  if (error) throw new Error(error.message);
  const row = (Array.isArray(data) ? data[0] : data) as DatabaseBroadcastRow | null;
  if (!row?.channel_id) throw new Error('The TDTV publication service returned an invalid broadcast.');
  const entry = mapBroadcastRow(row);
  directory.set(entry.channelId, entry);
  ownedDirectory.set(entry.channelId, entry);
  emitDirectoryChanged();
  return entry;
}

async function updateBroadcastStatus(
  channelId: string,
  status: TdtvBroadcastState
): Promise<TdtvBroadcastDirectoryEntry> {
  if (!supabase) throw new Error('Supabase is required to update a TDTV broadcast.');
  const owned = ownedDirectory.get(channelId);
  if (!owned) throw new Error('Reload your TDTV publications before changing this broadcast.');
  const { data, error } = await supabase.rpc('update_tdtv_broadcast_status', {
    p_channel_id: channelId,
    p_status: status,
    p_expected_updated_at: owned.updatedAt
  });
  if (error) throw new Error(error.message);
  const row = (Array.isArray(data) ? data[0] : data) as DatabaseBroadcastRow | null;
  if (!row?.channel_id) throw new Error('The TDTV broadcast service returned an invalid status.');
  const entry = mapBroadcastRow(row);
  if (status === 'CANCELLED' || status === 'ENDED') directory.delete(channelId);
  else directory.set(channelId, entry);
  ownedDirectory.set(channelId, entry);
  emitDirectoryChanged();
  return entry;
}

export function startTdtvBroadcast(channelId: string): Promise<TdtvBroadcastDirectoryEntry> {
  return updateBroadcastStatus(channelId, 'LIVE');
}

export function setTdtvBroadcastStandby(channelId: string): Promise<TdtvBroadcastDirectoryEntry> {
  return updateBroadcastStatus(channelId, 'STANDBY');
}

export function endTdtvBroadcast(channelId: string): Promise<TdtvBroadcastDirectoryEntry> {
  return updateBroadcastStatus(channelId, 'ENDED');
}

export function cancelTdtvBroadcast(channelId: string): Promise<TdtvBroadcastDirectoryEntry> {
  return updateBroadcastStatus(channelId, 'CANCELLED');
}

export async function sendTdtvBroadcastHeartbeat(channelId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase is required to send TDTV broadcast heartbeats.');
  const { error } = await supabase.rpc('heartbeat_tdtv_broadcast', { p_channel_id: channelId });
  if (error) throw new Error(error.message);
}

export function subscribeToTdtvBroadcastDirectory(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(DIRECTORY_CHANGED_EVENT, onChange);
  return () => window.removeEventListener(DIRECTORY_CHANGED_EVENT, onChange);
}

export function setTdtvBroadcastHeartbeatChannel(channelId: string, active: boolean): void {
  if (!channelId) return;
  if (active) heartbeatChannelIds.add(channelId);
  else heartbeatChannelIds.delete(channelId);
  if (typeof window === 'undefined') return;
  if (heartbeatChannelIds.size > 0 && heartbeatTimer === null) {
    heartbeatTimer = window.setInterval(() => {
      heartbeatChannelIds.forEach((id) => {
        void sendTdtvBroadcastHeartbeat(id).catch((error: unknown) => {
          console.warn('Unable to update TDTV broadcast heartbeat.', error);
        });
      });
    }, HEARTBEAT_INTERVAL_MS);
  } else if (heartbeatChannelIds.size === 0 && heartbeatTimer !== null) {
    window.clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

export function startTdtvBroadcastDirectorySync(): () => void {
  const client = supabase;
  if (!client || typeof window === 'undefined') return () => undefined;
  directorySyncUsers += 1;
  if (directorySyncUsers === 1) {
    void refreshTdtvBroadcastDirectory().catch((error: unknown) => {
      console.error('Unable to load the initial TDTV broadcast directory; live refresh will retry.', error);
    });
    const channel = client.channel('tdtv-broadcast-directory')
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'tdtv_broadcast_directory'
      }, () => {
        void refreshTdtvBroadcastDirectory().catch((error: unknown) => {
          console.error('Unable to refresh TDTV broadcast directory.', error);
        });
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') return;
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn('TDTV live directory updates disconnected; periodic refresh remains active.');
        }
      });
    directoryChannel = channel;
    refreshTimer = window.setInterval(() => {
      void refreshTdtvBroadcastDirectory().catch((error: unknown) => {
        console.error('Unable to refresh TDTV broadcast directory.', error);
      });
    }, REFRESH_INTERVAL_MS);
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    directorySyncUsers = Math.max(0, directorySyncUsers - 1);
    if (directorySyncUsers > 0) return;
    if (refreshTimer !== null) {
      window.clearInterval(refreshTimer);
      refreshTimer = null;
    }
    if (directoryChannel) {
      void client.removeChannel(directoryChannel);
      directoryChannel = null;
    }
  };
}
