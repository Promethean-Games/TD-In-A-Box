import { getCurrentUser } from './auth';
import { supabase } from './supabase';
import { db, normalizeTournament, type Tournament, type TournamentSync } from './tournament';
import { validateStandaloneMatch, type StandaloneMatchDetails } from './standaloneMatch';

type RemoteRecord = {
  id: string;
  sync_revision: number;
  sync_snapshot: unknown;
  sync_deleted_at: string | null;
};

type SyncStatus = { busy: boolean; error: string | null };
let status: SyncStatus = { busy: false, error: null };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | null = null;
let rerun = false;

export function getTournamentSyncStatus(): SyncStatus {
  return status;
}

export function subscribeTournamentSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  listeners.forEach((listener) => listener());
}

function setStatus(next: SyncStatus): void {
  status = next;
  notify();
}

function snapshot(tournament: Tournament): Tournament {
  const data = { ...tournament };
  delete data.sync;
  return data;
}

function readSnapshot(value: unknown, id: string): Tournament {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid tournament received from the server.');
  const data = value as Partial<Tournament>;
  if (data.id !== id || !Array.isArray(data.players) || !Array.isArray(data.matches)) {
    throw new Error('Invalid tournament received from the server.');
  }
  const normalized = normalizeTournament(data);
  if (!normalized) throw new Error('Invalid tournament received from the server.');
  normalized.sync = undefined;
  return normalized;
}

export async function saveStandaloneTournamentSnapshot(
  tournament: Tournament,
  expectedRevision: number,
  details?: StandaloneMatchDetails,
  advertisingVenueId?: string | null
): Promise<{ status: 'saved' | 'conflict'; revision: number; snapshot: Tournament | null; deleted: boolean }> {
  if (!supabase) throw new Error('Shared tournament storage is not configured.');
  const ownerId = getCurrentUser().id;
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error(`Unable to verify the tournament session: ${sessionError.message}`);
  if (ownerId === 'guest-user' || sessionData.session?.user.id !== ownerId) {
    throw new Error('Sign in to synchronize your tournaments.');
  }
  if (tournament.eventType !== 'STANDALONE_MATCH' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new Error('Invalid standalone tournament save request.');
  }
  if (details) {
    const errors = validateStandaloneMatch(details);
    if (errors.length) throw new Error(errors.join(' '));
  }
  const ownership = Boolean(advertisingVenueId);
  const { data, error } = await supabase.rpc(ownership ? 'save_director_tournament_with_venue' : 'save_director_tournament', {
    p_owner_id: ownerId,
    p_id: tournament.id,
    p_expected_revision: expectedRevision,
    p_snapshot: { ...snapshot(tournament), ...(details ? { standaloneDetails: details } : {}) },
    p_delete: false,
    ...(ownership ? { p_venue_id: advertisingVenueId } : {})
  });
  if (error) throw new Error(`Unable to synchronize "${tournament.name}": ${error.message}`);
  if (!data || typeof data !== 'object' ||
    (data.status !== 'saved' && data.status !== 'conflict') ||
    !Number.isSafeInteger(data.revision) || data.revision < 0) {
    throw new Error('The server returned an invalid tournament synchronization response.');
  }
  return {
    status: data.status,
    revision: data.revision,
    snapshot: data.snapshot == null ? null : readSnapshot(data.snapshot, tournament.id),
    deleted: data.deleted === true
  };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function current(ownerId: string, id: string): Tournament | undefined {
  return db.getSyncRecords(ownerId).find((entry) => entry.id === id);
}

function replace(ownerId: string, tournament: Tournament | null, id: string): void {
  db.setSyncRecord(ownerId, tournament, id);
  notify();
}

function applyRemote(ownerId: string, row: RemoteRecord): void {
  const local = current(ownerId, row.id);
  const deleted = Boolean(row.sync_deleted_at);
  const remote = row.sync_snapshot === null ? null : readSnapshot(row.sync_snapshot, row.id);
  if (!Number.isSafeInteger(row.sync_revision) || row.sync_revision < 0) throw new Error('Invalid tournament revision received from the server.');
  if (!local) {
    if (!deleted && remote) {
      replace(ownerId, { ...remote, sync: { ownerId, revision: row.sync_revision, generation: 0, dirty: false, deleted: false } }, row.id);
    }
    return;
  }
  const sync = local.sync!;
  if (sync.revision === row.sync_revision) return;
  if (sync.dirty) {
    if (sync.deleted === deleted && (deleted || (remote && canonical(normalizeTournament(snapshot(local))) === canonical(remote)))) {
      if (deleted) replace(ownerId, null, row.id);
      else replace(ownerId, { ...local, sync: { ...sync, revision: row.sync_revision, dirty: false, conflict: undefined } }, row.id);
      return;
    }
    replace(ownerId, { ...local, sync: { ...sync, conflict: { revision: row.sync_revision, snapshot: remote, deleted } } }, row.id);
  } else if (deleted) {
    replace(ownerId, null, row.id);
  } else if (remote) {
    replace(ownerId, { ...remote, sync: { ownerId, revision: row.sync_revision, generation: sync.generation, dirty: false, deleted: false } }, row.id);
  } else {
    throw new Error('A shared tournament has no recoverable snapshot.');
  }
}

async function performSync(ownerId: string): Promise<void> {
  if (!supabase) throw new Error('Shared tournament storage is not configured.');
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error(`Unable to verify the tournament session: ${sessionError.message}`);
  if (sessionData.session?.user.id !== ownerId || getCurrentUser().id !== ownerId) {
    throw new Error('Sign in to synchronize your tournaments.');
  }

  for (const tournament of db.getSyncRecords(ownerId)) {
    const sent = tournament.sync!;
    if (tournament.eventType === 'STANDALONE_MATCH' && sent.deleted && sent.deletionWorkflow !== 'standalone') {
      replace(ownerId, null, tournament.id);
      continue;
    }
    if (!sent.dirty || sent.conflict) continue;
    let result: { status?: string; revision?: number; snapshot?: unknown; deleted?: boolean } | null;
    if (tournament.eventType === 'STANDALONE_MATCH') {
      if (sent.deleted) {
        const { data, error } = await supabase.rpc('delete_director_standalone_match', {
          p_id: tournament.id,
          p_expected_revision: sent.revision
        });
        if (error) throw new Error(`Unable to delete "${tournament.name}": ${error.message}`);
        result = data as typeof result;
      } else {
        result = await saveStandaloneTournamentSnapshot(
          tournament, sent.revision, undefined, sent.revision === 0 ? sent.advertisingVenueId : null
        );
      }
    } else {
      const withVenue = sent.revision === 0 && Boolean(sent.advertisingVenueId);
      const { data, error } = await supabase.rpc(withVenue ? 'save_director_tournament_with_venue' : 'save_director_tournament', {
        p_owner_id: ownerId,
        p_id: tournament.id,
        p_expected_revision: sent.revision,
        p_snapshot: snapshot(tournament),
        p_delete: sent.deleted,
        ...(withVenue ? { p_venue_id: sent.advertisingVenueId } : {})
      });
      if (error) throw new Error(`Unable to synchronize "${tournament.name}": ${error.message}`);
      result = data as typeof result;
    }
    if (!result || !Number.isSafeInteger(result.revision) || (result.revision ?? -1) < 0) {
      throw new Error('The server returned an invalid tournament synchronization response.');
    }
    const latest = current(ownerId, tournament.id);
    if (!latest?.sync) continue;
    if (result.status === 'conflict') {
      applyRemote(ownerId, {
        id: tournament.id,
        sync_revision: result.revision!,
        sync_snapshot: result.snapshot ?? null,
        sync_deleted_at: result.deleted ? 'deleted' : null
      });
    } else if (result.status === 'saved') {
      if (sent.deleted && latest.sync.generation === sent.generation) {
        replace(ownerId, null, tournament.id);
      } else {
        const authoritative = result.snapshot != null && latest.sync.generation === sent.generation
          ? readSnapshot(result.snapshot, tournament.id)
          : latest;
        replace(ownerId, { ...authoritative, sync: {
          ...latest.sync, revision: result.revision!, dirty: latest.sync.generation !== sent.generation, conflict: undefined
        } }, tournament.id);
      }
    } else {
      throw new Error('The server returned an unknown tournament synchronization response.');
    }
  }

  let after = '';
  let hasMore = true;
  while (hasMore) {
    let query = supabase.from('tournaments')
      .select('id,sync_revision,sync_snapshot,sync_deleted_at')
      .eq('owner_id', ownerId)
      .not('sync_snapshot', 'is', null)
      .order('id')
      .limit(200);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error(`Unable to load shared tournaments: ${error.message}`);
    const rows = (data ?? []) as RemoteRecord[];
    for (const row of rows) applyRemote(ownerId, row);
    hasMore = rows.length === 200;
    if (hasMore) after = rows[rows.length - 1].id;
  }
}

export function syncTournaments(): Promise<void> {
  if (running) {
    rerun = true;
    return running;
  }
  const ownerId = getCurrentUser().id;
  if (!supabase || ownerId === 'guest-user') return Promise.resolve();
  setStatus({ busy: true, error: null });
  running = performSync(ownerId).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Tournament synchronization failed:', error);
    setStatus({ busy: false, error: message });
  }).finally(() => {
    running = null;
    if (status.busy) setStatus({ busy: false, error: null });
    if (rerun) {
      rerun = false;
      scheduleTournamentSync();
    }
  });
  return running;
}

export function scheduleTournamentSync(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = undefined; void syncTournaments(); }, 500);
}

export function resolveTournamentConflict(id: string, choice: 'local' | 'server'): void {
  const ownerId = getCurrentUser().id;
  const tournament = current(ownerId, id);
  const sync = tournament?.sync;
  const conflict = sync?.conflict;
  if (!tournament || !sync || !conflict) throw new Error('The tournament conflict is no longer available.');
  if (choice === 'local') {
    replace(ownerId, { ...tournament, sync: { ...sync, revision: conflict.revision, dirty: true, conflict: undefined } }, id);
  } else if (conflict.deleted) {
    replace(ownerId, null, id);
  } else if (conflict.snapshot) {
    const nextSync: TournamentSync = {
      ownerId, revision: conflict.revision, generation: sync.generation + 1, dirty: false, deleted: false
    };
    replace(ownerId, { ...conflict.snapshot, sync: nextSync }, id);
  } else {
    throw new Error('The server copy has no recoverable tournament snapshot.');
  }
  scheduleTournamentSync();
}

export function startTournamentSync(): () => void {
  if (!supabase) return () => undefined;
  const unsubscribe = db.subscribe(scheduleTournamentSync);
  const onOnline = () => scheduleTournamentSync();
  const onStorage = (event: StorageEvent) => {
    if (event.key === 'tdiab_tournaments') {
      notify();
      scheduleTournamentSync();
    }
  };
  window.addEventListener('online', onOnline);
  window.addEventListener('storage', onStorage);
  const interval = window.setInterval(scheduleTournamentSync, 15000);
  scheduleTournamentSync();
  return () => {
    unsubscribe();
    window.removeEventListener('online', onOnline);
    window.removeEventListener('storage', onStorage);
    window.clearInterval(interval);
    if (timer) clearTimeout(timer);
    timer = undefined;
  };
}
