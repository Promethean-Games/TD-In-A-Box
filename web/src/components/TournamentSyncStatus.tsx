import { useEffect, useState } from 'react';
import { getCurrentUser } from '@/lib/auth';
import { db } from '@/lib/tournament';
import {
  getTournamentSyncStatus, resolveTournamentConflict, subscribeTournamentSync, syncTournaments
} from '@/lib/tournamentSync';
import { useTournamentStore } from '@/store/tournamentStore';

export default function TournamentSyncStatus() {
  const [, refresh] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const hydrate = useTournamentStore((state) => state.hydrate);

  useEffect(() => {
    const unsubscribeSync = subscribeTournamentSync(() => refresh((value) => value + 1));
    const unsubscribeDatabase = db.subscribe(() => {
      hydrate();
      refresh((value) => value + 1);
    });
    return () => { unsubscribeSync(); unsubscribeDatabase(); };
  }, [hydrate]);

  const ownerId = getCurrentUser().id;
  if (ownerId === 'guest-user') return null;
  const records = db.getSyncRecords(ownerId);
  const conflicts = records.filter((record) => record.sync?.conflict);
  const pending = records.filter((record) => record.sync?.dirty && !record.sync.conflict);
  const status = getTournamentSyncStatus();
  if (!status.error && !actionError && !pending.length && !conflicts.length && !status.busy) return null;

  const resolve = (id: string, choice: 'local' | 'server') => {
    const message = choice === 'local'
      ? 'Replace the shared tournament with this device’s copy? Other changes to the shared copy will be lost.'
      : 'Replace this device’s copy with the shared tournament? Unsynchronized changes on this device will be lost.';
    if (!window.confirm(message)) return;
    try {
      resolveTournamentConflict(id, choice);
      setActionError(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <aside className="tournament-sync-banner" aria-live="polite">
      {status.busy && <p>Synchronizing tournaments…</p>}
      {pending.length > 0 && <p>{pending.length} tournament change(s) waiting to sync. Keep this browser’s data until synchronization completes.</p>}
      {(status.error || actionError) && <p role="alert">{actionError || status.error}</p>}
      {conflicts.map((tournament) => {
        const conflict = tournament.sync!.conflict!;
        return (
          <div className="tournament-sync-conflict" key={tournament.id}>
            <strong>Conflicting changes: {tournament.name}</strong>
            <p>This device: {tournament.sync!.deleted ? 'deleted' : `${tournament.players.length} players, ${tournament.matches.length} matches, updated ${tournament.updatedAt}`}</p>
            <p>Shared copy: {conflict.deleted ? 'deleted' : conflict.snapshot
              ? `${conflict.snapshot.name}, ${conflict.snapshot.players.length} players, ${conflict.snapshot.matches.length} matches, updated ${conflict.snapshot.updatedAt}`
              : 'unavailable; cannot replace this device’s copy'}</p>
            <button type="button" onClick={() => resolve(tournament.id, 'local')}>Keep this device’s copy</button>{' '}
            <button type="button" disabled={!conflict.deleted && !conflict.snapshot} onClick={() => resolve(tournament.id, 'server')}>Keep shared copy</button>
          </div>
        );
      })}
      {(status.error || pending.length > 0) && <button type="button" onClick={() => void syncTournaments()}>Retry sync</button>}
    </aside>
  );
}
