import { describe, expect, it } from 'vitest';
import { prepareStandaloneTournament } from './standaloneTournament';
import type { StandaloneMatchDetails } from './standaloneMatch';

const details: StandaloneMatchDetails = {
  title: '', venue: 'Hall', city: 'Austin', state: 'TX',
  scheduledStart: '2027-01-01T18:00:00Z', gameType: '9-Ball',
  payout: 'private payout', displayPayout: false,
  players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 3 }, { name: 'Bob', comment: '', raceTo: 7 }],
  breakFormat: 'WINNER', openingBreaker: 1
};

describe('standalone tournament preparation', () => {
  it('creates a two-player bracket without writing the tournament database', () => {
    const tournament = prepareStandaloneTournament('event-id', details);
    expect(tournament).toMatchObject({
      id: 'event-id', name: 'Alice vs. Bob', eventType: 'STANDALONE_MATCH',
      format: 'SINGLE_ELIMINATION', status: 'READY', tableCount: 1, bracketGenerated: true
    });
    expect(tournament.players.map((player) => player.displayName)).toEqual(['Alice', 'Bob']);
    expect(tournament.players.map((player) => player.identityMode)).toEqual(['LOCAL_ONLY', 'LOCAL_ONLY']);
    expect(tournament.matches).toHaveLength(1);
    expect(tournament.matches[0]).toMatchObject({
      round: 1, slot: 0, entrants: tournament.players.map((player) => player.id)
    });
    expect(tournament.tableAssignments).toEqual({ '1': tournament.matches[0].id });
    expect(JSON.stringify(tournament)).not.toContain('private payout');
  });
});
