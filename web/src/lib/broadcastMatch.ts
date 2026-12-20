import { getModifiedEliminationRacePlan, type Match, type Player, type Tournament } from '@/lib/tournament';
import type { BroadcastPlayerScore } from '@/lib/broadcast';

export function getBroadcastTableMatch(matches: Match[], tableNumber: number | null, assignments?: Record<string, string>): Match | null {
  if (tableNumber === null || !Number.isInteger(tableNumber) || tableNumber < 1) return null;
  if (assignments) return matches.find((match) => match.id === assignments[String(tableNumber)]) ?? null;
  return matches[tableNumber - 1] ?? null;
}

export function getNextBroadcastMatch(matches: Match[], assignments: Record<string, string>): Match | null {
  const assigned = new Set(Object.values(assignments));
  return matches.find((match) => !assigned.has(match.id) && match.state === 'PENDING') ?? null;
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

export function getBroadcastMatchRaceTo(match: Match | null, tournament: Tournament): number | undefined {
  if (!match) return undefined;
  const plan = getModifiedEliminationRacePlan(tournament, match.round);
  return match.stage === 'LOSERS' ? plan.losersRaceTo : plan.winnersRaceTo;
}
