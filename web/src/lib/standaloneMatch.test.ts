import { describe, expect, it } from 'vitest';
import {
  changeStandaloneScore,
  confirmStandaloneWinner,
  createStandaloneScore,
  overrideStandaloneBreaker,
  pendingStandaloneWinner,
  projectPublicStandaloneMatch,
  standaloneMatchTitle,
  undoStandaloneScore,
  validateStandaloneMatch,
  type BreakFormat,
  type StandaloneMatchDetails
} from './standaloneMatch';

function details(): StandaloneMatchDetails {
  return {
    title: '', venue: 'Pool Hall', city: '', state: '', scheduledStart: '2026-12-23T12:00:00Z',
    gameType: '9-Ball', payout: '$500', displayPayout: false,
    players: [
      { name: 'Alice', comment: 'Any custom note', raceTo: 2 },
      { name: 'Bob', comment: '', raceTo: 3 }
    ],
    breakFormat: 'WINNER', openingBreaker: 1
  };
}

describe('standalone match rules', () => {
  it('accepts manual player names, custom and empty comments, and unequal targets', () => {
    const match = details();
    expect(validateStandaloneMatch(match)).toEqual([]);
    expect(standaloneMatchTitle(match)).toBe('Alice vs. Bob');
    expect(createStandaloneScore(match)).toMatchObject({ scores: [0, 0], breaker: 1 });
    match.title = '  Challenge match  ';
    expect(standaloneMatchTitle(match)).toBe('Challenge match');
  });

  it('only includes explicitly public fields in its scoreboard projection', () => {
    const match = details();
    match.payout = 'private payout';
    match.displayPayout = true;
    const score = changeStandaloneScore(match, createStandaloneScore(match), 1, 1);
    const projection = projectPublicStandaloneMatch(match, score);
    expect(projection).toEqual({
      title: 'Alice vs. Bob', venue: 'Pool Hall', city: '', state: '',
      scheduledStart: '2026-12-23T12:00:00Z', gameType: '9-Ball',
      players: [
        { name: 'Alice', comment: 'Any custom note', raceTo: 2, score: 0 },
        { name: 'Bob', comment: '', raceTo: 3, score: 1 }
      ],
      breaker: 1, winner: null
    });
    expect(JSON.stringify(projection)).not.toContain('private payout');
    expect(projection).not.toHaveProperty('displayPayout');
    expect(projection).not.toHaveProperty('history');
    projection.players[0].name = 'Changed';
    expect(match.players[0].name).toBe('Alice');
  });

  it('enforces the race bounds, comment limit, and required fields', () => {
    const match = details();
    for (const raceTo of [1, 11]) {
      match.players[0].raceTo = raceTo;
      expect(validateStandaloneMatch(match)).toEqual([]);
    }
    for (const raceTo of [0, 12, 1.5, NaN]) {
      match.players[0].raceTo = raceTo;
      expect(validateStandaloneMatch(match)).toContain('Player 1 race must be between 1 and 11.');
    }
    match.players[0] = { name: ' ', comment: 'x'.repeat(41), raceTo: 5 };
    match.venue = '';
    match.scheduledStart = '';
    expect(validateStandaloneMatch(match)).toHaveLength(4);
    expect(() => createStandaloneScore(match)).toThrow();
  });

  it('rejects match details that cannot be published to TDTV', () => {
    const match = details();
    match.players = [{ ...match.players[0], name: 'a'.repeat(60) }, { ...match.players[1], name: 'b'.repeat(60) }];
    expect(validateStandaloneMatch(match)).toContain('Match title exceeds TDTV publication limits or is reserved.');
    match.title = 'Info';
    expect(validateStandaloneMatch(match)).toContain('Match title exceeds TDTV publication limits or is reserved.');
    match.title = 'Allowed';
    match.venue = 'a'.repeat(101);
    expect(validateStandaloneMatch(match)).toContain('Venue name must be at most 100 characters.');
  });

  it.each([
    ['WINNER', 0],
    ['LOSER', 1],
    ['ALTERNATE', 0]
  ] as [BreakFormat, 0 | 1][])('%s assigns the next break after a rack', (format, expected) => {
    const match = details();
    match.breakFormat = format;
    const result = changeStandaloneScore(match, createStandaloneScore(match), 0, 1);
    expect(result.scores).toEqual([1, 0]);
    expect(result.breaker).toBe(expected);
  });

  it('uses the selected opening breaker and changes alternate breaks after each rack', () => {
    const match = details();
    match.openingBreaker = 0;
    match.breakFormat = 'ALTERNATE';
    const initial = createStandaloneScore(match);
    const first = changeStandaloneScore(match, initial, 1, 1);
    const second = changeStandaloneScore(match, first, 1, 1);
    expect([initial.breaker, first.breaker, second.breaker]).toEqual([0, 1, 0]);
  });

  it('honors an overridden breaker for alternate breaks and undo', () => {
    const match = details();
    match.breakFormat = 'ALTERNATE';
    const overridden = overrideStandaloneBreaker(createStandaloneScore(match), 0);
    const scored = changeStandaloneScore(match, overridden, 1, 1);
    expect(scored.breaker).toBe(1);
    expect(undoStandaloneScore(scored)).toMatchObject({ breaker: 0, scores: [0, 0] });
    const manuallyChanged = overrideStandaloneBreaker(scored, 1);
    expect(undoStandaloneScore(manuallyChanged)).toMatchObject({ breaker: 1, scores: [0, 0] });
  });

  it('prevents negative scores, supports corrections and undoes scoring actions', () => {
    const match = details();
    const initial = createStandaloneScore(match);
    expect(() => changeStandaloneScore(match, initial, 0, -1)).toThrow('negative');
    expect(() => undoStandaloneScore(initial)).toThrow('no scoring action');
    const one = changeStandaloneScore(match, initial, 0, 1);
    const corrected = changeStandaloneScore(match, one, 0, -1);
    expect(corrected.scores).toEqual([0, 0]);
    expect(undoStandaloneScore(corrected)).toMatchObject({ scores: [1, 0], breaker: 0 });
    expect(initial.scores).toEqual([0, 0]);
  });

  it('requires explicit winner confirmation without changing broadcast state', () => {
    const match = details();
    const initial = createStandaloneScore(match);
    expect(() => confirmStandaloneWinner(match, initial)).toThrow('No player');
    const one = changeStandaloneScore(match, initial, 0, 1);
    const target = changeStandaloneScore(match, one, 0, 1);
    expect(pendingStandaloneWinner(match, target)).toBe(0);
    expect(() => changeStandaloneScore(match, target, 0, 1)).toThrow('Confirm');
    expect(() => changeStandaloneScore(match, target, 1, 1)).toThrow('Confirm');
    expect(pendingStandaloneWinner(match, changeStandaloneScore(match, target, 0, -1))).toBeNull();
    const confirmed = confirmStandaloneWinner(match, target);
    expect(confirmed.winner).toBe(0);
    expect(() => undoStandaloneScore(confirmed)).toThrow('confirmed');
  });

  it("determines the winner using the second player's independent target", () => {
    const match = details();
    let score = createStandaloneScore(match);
    score = changeStandaloneScore(match, score, 1, 1);
    score = changeStandaloneScore(match, score, 1, 1);
    expect(pendingStandaloneWinner(match, score)).toBeNull();
    score = changeStandaloneScore(match, score, 1, 1);
    expect(confirmStandaloneWinner(match, score).winner).toBe(1);
  });
});
