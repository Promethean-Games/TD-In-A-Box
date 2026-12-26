import type { RealtimeChannel } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { broadcastHostSession } from '@/lib/broadcastHostSession';
import { BroadcastHeartbeat, type HeartbeatHealth } from '@/lib/broadcastHeartbeat';

export type TdtvBroadcastState =
  | 'SCHEDULED'
  | 'STANDBY'
  | 'LIVE'
  | 'INTERRUPTED'
  | 'ENDED'
  | 'CANCELLED';

export interface TdtvBroadcastDirectoryEntry {
  broadcastId: string;
  relaySessionId: string;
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
  cameraAvailable: boolean;
  adminAssignedChannel?: boolean;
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

export interface ResolvedTdtvChannel {
  channelId: string;
  channelNumber: string;
  channelType: string;
  ownerId: string;
}

function readTdtvChannel(data: unknown): ResolvedTdtvChannel {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('The TDTV channel service returned an invalid assignment.');
  }
  const channel = data as Record<string, unknown>;
  if (typeof channel.channel_id !== 'string' || !channel.channel_id.trim() ||
    typeof channel.channel_number !== 'string' || !/^\d+$/.test(channel.channel_number) ||
    /^0+$/.test(channel.channel_number) ||
    typeof channel.channel_type !== 'string' || !channel.channel_type.trim() ||
    channel.channel_type.toUpperCase() === 'NETWORK' ||
    typeof channel.owner_id !== 'string' || !channel.owner_id.trim()) {
    throw new Error('The TDTV channel service returned an invalid assignment.');
  }
  return {
    channelId: channel.channel_id,
    channelNumber: channel.channel_number,
    channelType: channel.channel_type,
    ownerId: channel.owner_id
  };
}

export async function listMyTdtvChannels(): Promise<ResolvedTdtvChannel[]> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase authentication is required to list TDTV channels.');
  }
  const { data, error } = await supabase.rpc('list_my_tdtv_channels');
  if (error) throw new Error(`Unable to load your TDTV channels: ${error.message}`);
  if (!Array.isArray(data)) throw new Error('The TDTV channel service returned an invalid channel list.');
  const channels = data.map(readTdtvChannel);
  if (new Set(channels.map((channel) => channel.channelId)).size !== channels.length) {
    throw new Error('The TDTV channel service returned a duplicate channel.');
  }
  return channels;
}

export async function resolveTdtvChannel(tournamentId: string, existingChannelId?: string): Promise<ResolvedTdtvChannel> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase authentication is required to resolve a TDTV channel.');
  }
  if (!tournamentId.trim()) throw new Error('A tournament is required to resolve a TDTV channel.');
  const { data, error } = await supabase.rpc('resolve_tdtv_channel', {
    p_channel_id: existingChannelId?.trim() || null,
    p_channel_number: null,
    p_tournament_id: tournamentId
  });
  if (error) throw new Error(`Unable to resolve the TDTV channel: ${error.message}`);
  return readTdtvChannel(data);
}

async function resolveSelectedChannel(input: TdtvBroadcastPublishInput): Promise<ResolvedTdtvChannel> {
  if (!input.channelId.trim()) throw new Error('Select a TDTV channel before publishing.');
  return resolveTdtvChannel(input.tournamentId, input.channelId);
}
const DIRECTORY_CHANGED_EVENT = 'tdiab:tdtv-directory-changed';
const DIRECTORY_REFRESHED_EVENT = 'tdiab:tdtv-directory-refreshed';
const REFRESH_INTERVAL_MS = 45_000;
let directory = new Map<string, TdtvBroadcastDirectoryEntry>();
let ownedDirectory = new Map<string, TdtvBroadcastDirectoryEntry>();
let directoryChannel: RealtimeChannel | null = null;
let refreshTimer: number | null = null;
let directorySyncUsers = 0;
const heartbeatChannelIds = new Map<string, { broadcastId: string; relaySessionId: string; worker: BroadcastHeartbeat }>();

interface DatabaseBroadcastRow {
  broadcast_id?: string;
  relay_session_id?: string;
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
  camera_available?: boolean;
  admin_assigned_channel?: boolean;
}

function mapBroadcastRow(row: DatabaseBroadcastRow): TdtvBroadcastDirectoryEntry {
  const publicInfo = Object.fromEntries(
    Object.entries(row.public_info ?? {})
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  );
  return {
    broadcastId: row.broadcast_id ?? row.channel_id,
    relaySessionId: row.relay_session_id ?? '',
    tournamentId: row.tournament_id ?? row.channel_id,
    channelId: row.channel_id,
    channelNumber: String(row.channel_number ?? ''),
    tournamentName: row.title,
    venueName: row.venue_name ?? '',
    format: row.format ?? 'Tournament',
    scheduledStart: row.scheduled_start_at ?? null,
    timeZone: row.time_zone ?? 'UTC',
    status: row.status,
    publicInfo,
    updatedAt: row.updated_at,
    heartbeatAt: row.heartbeat_at ?? null,
    cameraAvailable: row.camera_available === true,
    adminAssignedChannel: row.admin_assigned_channel === true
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
  return ownedDirectory.get(tournamentId) ?? null;
}

export function clearOwnedTdtvBroadcasts(): void {
  if (broadcastHostSession.relay) {
    void broadcastHostSession.relay.stop();
    broadcastHostSession.relay = null;
  }
  ownedDirectory = new Map();
  Array.from(heartbeatChannelIds.keys()).forEach((channelId) => {
    setTdtvBroadcastHeartbeatChannel(channelId, false);
  });
  emitDirectoryChanged();
}

export async function refreshTdtvBroadcastDirectory(): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  const clearCameraAvailability = () => {
    if (!Array.from(directory.values()).some((entry) => entry.cameraAvailable)) return;
    directory = new Map(Array.from(directory, ([id, entry]) => [id, { ...entry, cameraAvailable: false }]));
    emitDirectoryChanged();
  };
  let response;
  try {
    response = await supabase.rpc('get_tdtv_directory_with_event_ids');
  } catch (error) {
    clearCameraAvailability();
    throw error;
  }
  const { data, error } = response;
  if (error) {
    clearCameraAvailability();
    throw new Error(`Unable to load the TDTV broadcast directory: ${error.message}`);
  }
  const rows = Array.isArray(data) ? data as DatabaseBroadcastRow[] : [];
  const entries = rows.map(mapBroadcastRow);
  const ownedChanged = Array.from(ownedDirectory.values()).some((owned) => {
    const updated = entries.find((entry) => entry.broadcastId === owned.broadcastId);
    return updated && (updated.channelId !== owned.channelId || updated.channelNumber !== owned.channelNumber ||
      updated.updatedAt !== owned.updatedAt);
  });
  if (ownedChanged) await refreshOwnedTdtvBroadcasts();
  replaceDirectory(entries);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(DIRECTORY_REFRESHED_EVENT));
  }
}

export async function assignAdminBroadcastChannel(
  broadcastId: string,
  channelId: string,
  channelNumber: string,
  expectedUpdatedAt: string
): Promise<void> {
  if (!supabase) throw new Error('Supabase is required to assign a broadcast channel.');
  const { error } = await supabase.rpc('admin_assign_tdtv_broadcast', {
    p_broadcast_id: broadcastId,
    p_channel_id: channelId,
    p_channel_number: channelNumber,
    p_expected_updated_at: expectedUpdatedAt
  });
  if (error) throw new Error(error.message);
  try {
    await refreshTdtvBroadcastDirectory();
  } catch (refreshError) {
    throw new Error(`The assignment was saved, but the directory could not be refreshed: ${refreshError instanceof Error ? refreshError.message : 'Unknown error'}`);
  }
}

export async function refreshOwnedTdtvBroadcasts(): Promise<TdtvBroadcastDirectoryEntry[]> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase authentication is required to manage a TDTV publication.');
  }
  const { data, error } = await supabase.rpc('get_my_tdtv_broadcasts');
  if (error) throw new Error(`Unable to load your TDTV publications: ${error.message}`);
  const rows = Array.isArray(data) ? data as DatabaseBroadcastRow[] : [];
  const owned = rows.map(mapBroadcastRow);
  ownedDirectory = new Map(owned.map((entry) => [entry.tournamentId, entry]));
  emitDirectoryChanged();
  return owned;
}

export async function publishTdtvBroadcast(input: TdtvBroadcastPublishInput): Promise<TdtvBroadcastDirectoryEntry> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is required to publish a broadcast to TDTV.');
  }
  const channel = await resolveSelectedChannel(input);
  const { data, error } = await supabase.rpc('publish_tdtv_broadcast', {
    p_payload: {
      tournament_id: input.tournamentId,
      channel_id: channel.channelId,
      channel_number: channel.channelNumber,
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
  await refreshOwnedTdtvBroadcasts();
  const entry = getOwnedTdtvBroadcastByTournamentId(input.tournamentId);
  if (!entry?.relaySessionId) throw new Error('Unable to load the published TDTV broadcast session.');
  directory.set(entry.channelId, entry);
  emitDirectoryChanged();
  return entry;
}

export async function goLiveTdtvBroadcast(
  input: TdtvBroadcastPublishInput, options?: { reuseStandaloneSession: boolean }
): Promise<TdtvBroadcastDirectoryEntry> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is required to publish a broadcast to TDTV.');
  }
  const channel = await resolveSelectedChannel(input);
  const { data, error } = await supabase.rpc(options?.reuseStandaloneSession ? 'go_live_standalone_match' : 'go_live_tdtv_broadcast', {
    p_payload: {
      tournament_id: input.tournamentId,
      channel_id: channel.channelId,
      channel_number: channel.channelNumber,
      title: input.tournamentName,
      venue_name: input.venueName,
      format: input.format,
      scheduled_start_at: input.scheduledStart,
      time_zone: input.timeZone,
      public_info: input.publicInfo
    }
  });
  if (error) throw new Error(error.message);
  const row = (Array.isArray(data) ? data[0] : data) as DatabaseBroadcastRow | null;
  if (!row?.channel_id || !row.broadcast_id || !row.relay_session_id || row.status !== 'LIVE') {
    throw new Error('The TDTV publication service returned an invalid live broadcast.');
  }
  const entry = mapBroadcastRow(row);
  for (const previous of ownedDirectory.values()) {
    if (previous.channelId === entry.channelId && previous.broadcastId !== entry.broadcastId &&
      previous.status !== 'ENDED' && previous.status !== 'CANCELLED') {
      ownedDirectory.set(previous.tournamentId, { ...previous, status: 'ENDED' });
    }
  }
  directory.set(entry.channelId, entry);
  ownedDirectory.set(entry.tournamentId, entry);
  emitDirectoryChanged();
  return entry;
}

async function updateBroadcastStatus(
  channelId: string,
  broadcastId: string,
  status: TdtvBroadcastState
): Promise<TdtvBroadcastDirectoryEntry> {
  if (!supabase) throw new Error('Supabase is required to update a TDTV broadcast.');
  const owned = Array.from(ownedDirectory.values()).find((entry) =>
    entry.channelId === channelId && entry.broadcastId === broadcastId
  );
  if (!owned || owned.status === 'ENDED' || owned.status === 'CANCELLED') {
    throw new Error('This broadcast was replaced or ended. Reload before changing its status.');
  }
  const { data, error } = await supabase.rpc('update_tdtv_broadcast_session', {
    p_broadcast_id: owned.broadcastId,
    p_relay_session_id: owned.relaySessionId,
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
  ownedDirectory.set(entry.tournamentId, entry);
  emitDirectoryChanged();
  return entry;
}

export function startTdtvBroadcast(channelId: string, broadcastId: string): Promise<TdtvBroadcastDirectoryEntry> {
  return updateBroadcastStatus(channelId, broadcastId, 'LIVE');
}

export function setTdtvBroadcastStandby(channelId: string, broadcastId: string): Promise<TdtvBroadcastDirectoryEntry> {
  return updateBroadcastStatus(channelId, broadcastId, 'STANDBY');
}

export function endTdtvBroadcast(channelId: string, broadcastId: string): Promise<TdtvBroadcastDirectoryEntry> {
  return updateBroadcastStatus(channelId, broadcastId, 'ENDED');
}

export function cancelTdtvBroadcast(channelId: string, broadcastId: string): Promise<TdtvBroadcastDirectoryEntry> {
  return updateBroadcastStatus(channelId, broadcastId, 'CANCELLED');
}

export async function sendTdtvBroadcastHeartbeat(channelId: string, broadcastId: string, relaySessionId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase is required to send TDTV broadcast heartbeats.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const { error } = await supabase.rpc('heartbeat_tdtv_broadcast_session', {
      p_channel_id: channelId,
      p_broadcast_id: broadcastId,
      p_relay_session_id: relaySessionId
    }).abortSignal(controller.signal);
    if (error) throw new Error(error.message);
  } finally {
    clearTimeout(timeout);
  }
}

export function subscribeToTdtvBroadcastDirectory(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(DIRECTORY_CHANGED_EVENT, onChange);
  return () => window.removeEventListener(DIRECTORY_CHANGED_EVENT, onChange);
}

export function subscribeToTdtvBroadcastDirectoryRefresh(onRefresh: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(DIRECTORY_REFRESHED_EVENT, onRefresh);
  return () => window.removeEventListener(DIRECTORY_REFRESHED_EVENT, onRefresh);
}

export function setTdtvBroadcastHeartbeatChannel(channelId: string, active: boolean, broadcastId?: string, relaySessionId?: string): void {
  if (!channelId) return;
  const previous = heartbeatChannelIds.get(channelId);
  if (active) {
    if (!broadcastId || !relaySessionId) throw new Error('A broadcast session is required for TDTV heartbeats.');
    if (previous?.broadcastId === broadcastId && previous.relaySessionId === relaySessionId) return;
    previous?.worker.stop();
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const worker = new BroadcastHeartbeat(async () => {
      await sendTdtvBroadcastHeartbeat(channelId, broadcastId, relaySessionId);
      if (Array.from(ownedDirectory.values()).some((entry) => entry.broadcastId === broadcastId && entry.status === 'INTERRUPTED')) {
        void refreshOwnedTdtvBroadcasts().catch((error: unknown) => {
          console.error('Unable to refresh recovered broadcast status.', error);
        });
      }
    }, emitDirectoryChanged);
    heartbeatChannelIds.set(channelId, { broadcastId, relaySessionId, worker });
    worker.start();
  } else {
    if (broadcastId && (previous?.broadcastId !== broadcastId || previous.relaySessionId !== relaySessionId)) return;
    previous?.worker.stop();
    heartbeatChannelIds.delete(channelId);
    emitDirectoryChanged();
  }
}

export function getBroadcastHeartbeatHealth(channelId: string, broadcastId: string): HeartbeatHealth | null {
  const entry = heartbeatChannelIds.get(channelId);
  return entry?.broadcastId === broadcastId ? entry.worker.health : null;
}

export function reconcileBroadcastHeartbeat(channelId: string, broadcastId: string): void {
  const entry = heartbeatChannelIds.get(channelId);
  if (entry?.broadcastId === broadcastId) entry.worker.wake();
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
