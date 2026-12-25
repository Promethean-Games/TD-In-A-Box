import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import StandaloneViewerScore from './StandaloneViewerScore';
import type { PublicStandaloneRecord } from '@/lib/standaloneMatchApi';
import type { ReplayStandaloneScore } from '@/lib/instantReplay';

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
    expect(markup).not.toContain('>FINAL<');
  });
  it('shows final scores and the gold trophy without a breaker or private payout', () => {
    const markup = renderToStaticMarkup(<StandaloneViewerScore record={record} />);
    expect(markup).toContain('FINAL');
    expect(markup).toContain('Alice');
    expect(markup).toContain('aria-label="Alice winner"');
    expect(markup).toContain('standalone-viewer-score__winner');
    expect(markup).not.toContain('is breaking');
    expect(markup).not.toContain('>Winner<');
    expect(markup).toContain('Race to 7/9');
    expect(markup).toContain('Bob score 6');
    expect(markup).not.toContain('payout');
    expect(markup).toContain('Fargo 503');
    expect(markup.indexOf('FINAL')).toBeLessThan(markup.indexOf('9-Ball'));
    expect(markup).not.toContain('MATCH');
  });
  it.each([[5, 5, '5'], [7, 7, '7'], [4, 5, '4/5'], [7, 9, '7/9'], [9, 6, '9/6']])(
    'places the race %i/%i between scores without reordering',
    (first, second, label) => {
      const live = { ...record, data: { ...record.data, status: 'IN_PROGRESS' as const, winner: null,
        players: [{ ...record.data.players[0], raceTo: first }, { ...record.data.players[1], raceTo: second, comment: 'APA 6' }] as PublicStandaloneRecord['data']['players'] } };
      const markup = renderToStaticMarkup(<StandaloneViewerScore record={live} />);
      expect(markup.match(/Race to /g)).toHaveLength(1);
      expect(markup).toContain(`Race to ${label}`);
      expect(markup.indexOf('Alice score 7')).toBeLessThan(markup.indexOf(`Race to ${label}`));
      expect(markup.indexOf(`Race to ${label}`)).toBeLessThan(markup.indexOf('Bob score 6'));
      expect(markup.indexOf('Fargo 503')).toBeLessThan(markup.indexOf('Alice score 7'));
      expect(markup.indexOf('APA 6')).toBeGreaterThan(markup.indexOf('Bob score 6'));
    }
  );
  it('renders historical comments and tolerates older snapshots without comments', () => {
    const snapshot: ReplayStandaloneScore = { revision: 1, gameType: '9-Ball', status: 'IN_PROGRESS', breaker: 0, winner: null,
      players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 9, score: 2 }, { name: 'Bob', raceTo: 6, score: 1 }] };
    const markup = renderToStaticMarkup(<StandaloneViewerScore snapshot={snapshot} />);
    expect(markup).toContain('Fargo 503');
    expect(markup).toContain('Race to 9/6');
    expect(markup).toContain('aria-label="Alice is breaking"');
    expect(markup).not.toContain('undefined');
  });
});
