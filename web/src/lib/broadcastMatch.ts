import type { Match, Player } from '@/lib/tournament';
import type { BroadcastPlayerScore } from '@/lib/broadcast';

export function getBroadcastTableMatch(matches: Match[], tableNumber: number | null): Match | null {
  if (tableNumber === null || !Number.isInteger(tableNumber) || tableNumber < 1) return null;
  return matches[tableNumber - 1] ?? null;
}

export function getBroadcastMatchPlayers(match: Match | null, players: Player[]): [BroadcastPlayerScore, BroadcastPlayerScore] {
  const playerForSlot = (index: number): BroadcastPlayerScore => {
    const player = players.find((entry) => entry.id === match?.entrants[index]);
    return {
      id: player?.id ?? '',
      name: player?.displayName ?? 'Open table',
      score: Math.max(0, Number(player?.wins ?? 0))
    };
  };
  return [playerForSlot(0), playerForSlot(1)];
}
