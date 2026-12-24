import type { StandaloneMatchDetails } from '@/lib/standaloneMatch';

export interface PlayerIntroduction {
  startedAt: number;
  expiresAt: number;
  gameType: string;
  players: [{ name: string; comment: string; raceTo: number }, { name: string; comment: string; raceTo: number }];
}

export function createPlayerIntroduction(details: StandaloneMatchDetails, now = Date.now()): PlayerIntroduction {
  const player = (index: 0 | 1) => ({
    name: details.players[index].name,
    comment: details.players[index].comment,
    raceTo: details.players[index].raceTo
  });
  return { startedAt: now, expiresAt: now + 10_000, gameType: details.gameType, players: [player(0), player(1)] };
}

export function isPlayerIntroduction(value: unknown): value is PlayerIntroduction {
  if (!value || typeof value !== 'object') return false;
  const intro = value as Record<string, unknown>;
  return typeof intro.startedAt === 'number' && Number.isFinite(intro.startedAt) &&
    typeof intro.expiresAt === 'number' && intro.expiresAt - intro.startedAt === 10_000 &&
    typeof intro.gameType === 'string' && intro.gameType.length <= 60 &&
    Array.isArray(intro.players) && intro.players.length === 2 && intro.players.every((player: unknown) => {
      if (!player || typeof player !== 'object') return false;
      const item = player as Record<string, unknown>;
      return typeof item.name === 'string' && item.name.length <= 200 &&
        typeof item.comment === 'string' && item.comment.length <= 40 &&
        typeof item.raceTo === 'number' && Number.isInteger(item.raceTo) && item.raceTo >= 1 && item.raceTo <= 11;
    });
}
