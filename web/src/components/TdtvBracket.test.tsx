import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import TdtvBracket, { TdtvBracketBoard } from './TdtvBracket';
import type { PublicBracket } from '@/lib/tdtvBracket';

const bracket: PublicBracket = {
  name: 'Weekend Open',
  bracketGenerated: true,
  players: [{ id: 'a', displayName: 'Alice' }, { id: 'b', displayName: 'Bob' }],
  matches: [
    { id: 'final', stage: 'FINAL', round: 1, slot: 0, entrants: [], winnerId: null, state: 'PENDING', score: null },
    { id: 'losers', stage: 'LOSERS', round: 1, slot: 0, entrants: ['b'], winnerId: 'b', state: 'BYE', score: null },
    { id: 'winners', stage: 'WINNERS', round: 1, slot: 0, entrants: ['a', 'b'], winnerId: 'a', state: 'COMPLETE', score: '5-3' }
  ]
};

describe('viewer tournament bracket', () => {
  it('renders a collapsed accordion', () => {
    const markup = renderToStaticMarkup(<TdtvBracket broadcastId="broadcast" />);
    expect(markup).toContain('<details');
    expect(markup).toContain('<summary>Tournament Bracket</summary>');
    expect(markup).not.toContain('<details open');
  });

  it('shows read-only rounds, winners, byes, scores, and pending entrants', () => {
    const markup = renderToStaticMarkup(<TdtvBracketBoard bracket={bracket} />);
    expect(markup.indexOf('Winners Bracket')).toBeLessThan(markup.indexOf('Losers Bracket'));
    expect(markup.indexOf('Losers Bracket')).toBeLessThan(markup.indexOf('Grand Final'));
    expect(markup).toContain('Alice');
    expect(markup).toContain('Bob');
    expect(markup).toContain('Winner');
    expect(markup).toContain('Bye');
    expect(markup).toContain('5-3');
    expect(markup).toContain('To be determined');
    expect(markup).not.toContain('<button');
    expect(markup).not.toContain('<input');
  });

  it('explains when a bracket has not been generated', () => {
    const markup = renderToStaticMarkup(<TdtvBracketBoard bracket={{ ...bracket, bracketGenerated: false }} />);
    expect(markup).toContain('has not been generated');
    expect(markup).not.toContain('Alice');
  });
});
