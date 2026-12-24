// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PlayerIntroduction from './PlayerIntroduction';
import { createPlayerIntroduction } from '@/lib/playerIntroduction';
import type { StandaloneMatchDetails } from '@/lib/standaloneMatch';

const details: StandaloneMatchDetails = {
  title: '', venue: 'Hall', city: '', state: '', scheduledStart: '2027-01-01T12:00:00Z',
  gameType: '9-Ball', payout: 'private payout', displayPayout: false, breakFormat: 'WINNER', openingBreaker: 0,
  players: [{ name: 'Alice with a very long name', comment: 'Fargo 503', raceTo: 7 },
    { name: 'Bob', comment: '', raceTo: 9 }]
};
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('player introduction', () => {
  it('shows only allowlisted details and expires after ten seconds', () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    const intro = createPlayerIntroduction(details);
    const { container } = render(<PlayerIntroduction intro={intro} />);
    expect(screen.getByText('Alice with a very long name')).toBeTruthy();
    expect(screen.getByText('Fargo 503')).toBeTruthy();
    expect(screen.getByText('Race to 7')).toBeTruthy();
    expect(screen.getByText('Race to 9')).toBeTruthy();
    expect(screen.getByText('9-Ball')).toBeTruthy();
    expect(container.textContent).not.toContain('private payout');
    expect(container.querySelector('.player-introduction__player--2 span')).toBeNull();
    act(() => vi.advanceTimersByTime(9_600));
    expect(screen.getByRole('region', { name: 'Player introduction' }).className).toContain('leaving');
    act(() => vi.advanceTimersByTime(400));
    expect(screen.queryByRole('region', { name: 'Player introduction' })).toBeNull();
  });

  it('respects late joins and replay suppression', () => {
    vi.useFakeTimers();
    vi.setSystemTime(104_000);
    const intro = createPlayerIntroduction(details, 100_000);
    const { rerender } = render(<PlayerIntroduction intro={intro} />);
    expect(screen.getByRole('region', { name: 'Player introduction' })).toBeTruthy();
    rerender(<PlayerIntroduction intro={intro} suppressed />);
    expect(screen.queryByRole('region', { name: 'Player introduction' })).toBeNull();
    rerender(<PlayerIntroduction intro={intro} />);
    act(() => vi.advanceTimersByTime(6_000));
    expect(screen.queryByRole('region', { name: 'Player introduction' })).toBeNull();
  });

  it('renders a maximum-length comment as plain text', () => {
    const comment = '<strong>' + 'x'.repeat(23) + '</strong>';
    expect(comment).toHaveLength(40);
    const intro = createPlayerIntroduction({
      ...details, players: [{ ...details.players[0], comment }, details.players[1]]
    });
    const { container } = render(<PlayerIntroduction intro={intro} />);
    expect(screen.getByText(comment)).toBeTruthy();
    expect(container.querySelector('.player-introduction__player span strong')).toBeNull();
  });
});
