import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import StandaloneViewerScore from './StandaloneViewerScore';
import type { PublicStandaloneRecord } from '@/lib/standaloneMatchApi';

describe('standalone viewer scoreboard', () => {
  const record: PublicStandaloneRecord = {
      tournamentId: 'match', version: 3, data: {
        title: 'Alice vs. Bob', venue: 'Hall', city: '', state: '', scheduledStart: '2027-01-01T12:00:00Z',
        gameType: '9-Ball', status: 'COMPLETED', breaker: 1, winner: 0,
        players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 7, score: 7 },
          { name: 'Bob', comment: '', raceTo: 9, score: 6 }]
      }
  };
  it('shows the current breaker beside their name and moves it when the breaker changes', () => {
    const live = { ...record, data: { ...record.data, status: 'IN_PROGRESS' as const, winner: null } };
    const markup = renderToStaticMarkup(<StandaloneViewerScore record={live} />);
    expect(markup).toContain('aria-label="Bob is breaking"');
    expect(markup).not.toContain('· Break');
    expect(markup).not.toContain('winner"');
    const changed = renderToStaticMarkup(<StandaloneViewerScore record={{ ...live, data: { ...live.data, breaker: 0 } }} />);
    expect(changed).toContain('aria-label="Alice is breaking"');
    expect(changed).not.toContain('aria-label="Bob is breaking"');
    expect(markup).toContain('standalone-viewer-score__final-placeholder');
  });
  it('shows final scores and the gold trophy without a breaker or private metadata', () => {
    const markup = renderToStaticMarkup(<StandaloneViewerScore record={record} />);
    expect(markup).toContain('FINAL');
    expect(markup).toContain('Alice');
    expect(markup).toContain('aria-label="Alice winner"');
    expect(markup).toContain('standalone-viewer-score__winner');
    expect(markup).not.toContain('is breaking');
    expect(markup).not.toContain('>Winner<');
    expect(markup).toContain('Race to 7');
    expect(markup).toContain('Race to 9');
    expect(markup).toContain('Bob score 6');
    expect(markup).not.toContain('payout');
    expect(markup).not.toContain('Fargo 503');
    expect(markup).not.toContain('MATCH');
  });
});
