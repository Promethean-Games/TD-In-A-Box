import { describe, expect, it } from 'vitest';
import { getBroadcastMatchPlayers, getBroadcastTableMatch } from './broadcastMatch';
import type { Match, Player } from './tournament';

function match(id: string, slot: number, entrants: string[]): Match {
  return { id, round: 1, slot, entrants, winnerId: null, loserId: null, state: 'READY', result: null };
}

function player(id: string, wins: number): Player {
  return {
    id, displayName: `Player ${id}`, entryOrder: 0, seed: 0, status: 'ACTIVE',
    wins, losses: 0, eliminated: false, identityMode: 'LOCAL_ONLY', universalProfileId: null
  };
}

describe('broadcast table match', () => {
  const first = match('match-1', 0, ['c', 'd']);
  const fifth = match('match-5', 4, ['a', 'b']);
  const tableMatches = [first, fifth];
  const players = [player('a', 1), player('b', 2), player('c', 3), player('d', 4)];

  it('uses the same table order as the match controls rather than roster order', () => {
    const tableOne = getBroadcastTableMatch(tableMatches, 1);
    expect(tableOne?.id).toBe('match-1');
    expect(getBroadcastMatchPlayers(tableOne, players)).toEqual([
      { id: 'c', name: 'Player c', score: 3 },
      { id: 'd', name: 'Player d', score: 4 }
    ]);
    expect(getBroadcastTableMatch(tableMatches, 2)?.id).toBe('match-5');
  });

  it('does not substitute an unrelated match when the table is unmapped or empty', () => {
    for (const table of [null, 0, -1, 1.5, 3]) {
      expect(getBroadcastTableMatch(tableMatches, table)).toBeNull();
    }
    expect(getBroadcastMatchPlayers(null, players)).toEqual([
      { id: '', name: 'Open table', score: 0 },
      { id: '', name: 'Open table', score: 0 }
    ]);
  });

  it('preserves entrant order and handles an unknown player', () => {
    expect(getBroadcastMatchPlayers(match('unknown', 0, ['missing', 'a']), players)).toEqual([
      { id: '', name: 'Open table', score: 0 },
      { id: 'a', name: 'Player a', score: 1 }
    ]);
  });
});
