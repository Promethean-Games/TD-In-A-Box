import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import StandaloneViewerScore from './StandaloneViewerScore';
import type { PublicStandaloneRecord } from '@/lib/standaloneMatchApi';

describe('standalone viewer scoreboard', () => {
  it('shows unequal races, scores, breaker and final winner without private metadata', () => {
    const record: PublicStandaloneRecord = {
      tournamentId: 'match', version: 3, data: {
        title: 'Alice vs. Bob', venue: 'Hall', city: '', state: '', scheduledStart: '2027-01-01T12:00:00Z',
        gameType: '9-Ball', status: 'COMPLETED', breaker: 1, winner: 0,
        players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 7, score: 7 },
          { name: 'Bob', comment: '', raceTo: 9, score: 6 }]
      }
    };
    const markup = renderToStaticMarkup(<StandaloneViewerScore record={record} />);
    expect(markup).toContain('FINAL');
    expect(markup).toContain('Alice · Winner');
    expect(markup).toContain('Race to 7');
    expect(markup).toContain('Race to 9 · Break');
    expect(markup).toContain('Bob score 6');
    expect(markup).not.toContain('payout');
  });
});
