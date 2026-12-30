import { getNumberedRosterName, hasRosterName } from './rosterNames';
import { normalizePlayer, type Player } from './tournament';
import type { RosterEntry } from './registration';

/**
 * Adds newly confirmed registrations to the local roster and removes entries that are no longer confirmed.
 * `synced` remembers ids already added so a director's local removal is not silently undone.
 */
export function reconcileRoster(players: Player[], entries: RosterEntry[], synced: ReadonlySet<string>) {
  const nextSynced = new Set(synced);
  const excluded = new Set(entries.filter((entry) => entry.status && entry.status !== 'CONFIRMED').map((entry) => entry.playerId));
  const next = players.filter((player) => !excluded.has(player.id));
  let changed = next.length !== players.length;
  excluded.forEach((id) => nextSynced.delete(id));

  for (const entry of entries) {
    if (entry.status !== 'CONFIRMED') continue;
    const present = next.some((player) => player.id === entry.playerId);
    if (!present && !nextSynced.has(entry.playerId)) {
      const names = next.map((player) => player.displayName);
      const order = next.reduce((highest, player) => Math.max(highest, player.entryOrder), 0) + 1;
      next.push(normalizePlayer({
        id: entry.playerId,
        displayName: hasRosterName(names, entry.name) ? getNumberedRosterName(names, entry.name) : entry.name,
        entryOrder: order,
        seed: order,
        identityMode: 'LOCAL_ONLY'
      }, order));
      changed = true;
    }
    nextSynced.add(entry.playerId);
  }
  return { players: next, synced: nextSynced, changed };
}
