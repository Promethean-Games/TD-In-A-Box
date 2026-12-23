import { getCurrentUser } from './auth';
import { getStandaloneMatch } from './standaloneMatchApi';
import { prepareStandaloneTournament } from './standaloneTournament';
import { supabase } from './supabase';
import { db, normalizeTournament } from './tournament';
import { saveStandaloneTournamentSnapshot } from './tournamentSync';

export async function loadStandaloneTournament(id: string): Promise<void> {
  if (!supabase) throw new Error('Shared tournament storage is not configured.');
  const ownerId = getCurrentUser().id;
  const { data: session, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error(`Unable to verify the tournament session: ${sessionError.message}`);
  if (ownerId === 'guest-user' || session.session?.user.id !== ownerId) {
    throw new Error('Sign in to open this match.');
  }
  const { data, error } = await supabase.from('tournaments')
    .select('id,event_type,sync_revision,sync_snapshot,sync_deleted_at')
    .eq('owner_id', ownerId).eq('id', id).maybeSingle();
  if (error) throw new Error(`Unable to load the match: ${error.message}`);
  if (!data || data.id !== id || data.event_type !== 'STANDALONE_MATCH' || data.sync_deleted_at ||
    !Number.isSafeInteger(data.sync_revision) || data.sync_revision < 0) {
    throw new Error('Match not found or unavailable to this account.');
  }

  let revision: number = data.sync_revision;
  let rawSnapshot: unknown = data.sync_snapshot;
  if (rawSnapshot === null) {
    const match = await getStandaloneMatch(id);
    const result = await saveStandaloneTournamentSnapshot(
      prepareStandaloneTournament(id, match.details), revision
    );
    if (result.deleted || !result.snapshot) {
      throw new Error('The match changed while its tournament snapshot was being prepared. Please reopen it.');
    }
    revision = result.revision;
    rawSnapshot = result.snapshot;
  }
  if (!rawSnapshot || typeof rawSnapshot !== 'object' || Array.isArray(rawSnapshot)) {
    throw new Error('The match tournament snapshot is invalid.');
  }
  const snapshot = normalizeTournament(rawSnapshot);
  if (!snapshot || snapshot.id !== id || snapshot.eventType !== 'STANDALONE_MATCH' ||
    snapshot.players.length !== 2 || snapshot.matches.length !== 1 ||
    snapshot.tableAssignments?.['1'] !== snapshot.matches[0].id) {
    throw new Error('The match tournament snapshot is invalid.');
  }
  const local = db.getSyncRecords(ownerId).find((record) => record.id === id);
  if (local?.sync?.dirty || local?.sync?.conflict) {
    throw new Error('This match has unsynchronized local changes. Resolve them before opening it.');
  }
  db.setSyncRecord(ownerId, {
    ...snapshot,
    sync: { ownerId, revision, generation: local?.sync?.generation ?? 0, dirty: false, deleted: false }
  }, id);
}
