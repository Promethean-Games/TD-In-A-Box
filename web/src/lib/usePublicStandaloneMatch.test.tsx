// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicStandaloneRecord } from '@/lib/standaloneMatchApi';
import { usePublicStandaloneMatch } from './usePublicStandaloneMatch';

const api = vi.hoisted(() => ({ get: vi.fn(), subscribe: vi.fn() }));
vi.mock('@/lib/standaloneMatchApi', () => ({
  getPublicStandaloneMatch: api.get,
  subscribeToPublicStandaloneMatch: api.subscribe
}));

const record = (version: number, score: number): PublicStandaloneRecord => ({
  tournamentId: 'match', version, data: {
    title: 'Alice vs. Bob', venue: 'Hall', city: '', state: '', scheduledStart: '2027-01-01T12:00:00Z',
    gameType: '9-Ball', status: 'IN_PROGRESS', breaker: 0, winner: null,
    players: [{ name: 'Alice', comment: '', raceTo: 7, score }, { name: 'Bob', comment: '', raceTo: 9, score: 0 }]
  }
});

beforeEach(() => {
  vi.clearAllMocks();
  api.subscribe.mockReturnValue(vi.fn());
});
afterEach(cleanup);

describe('public standalone match subscription', () => {
  it('loads the initial score, ignores older changes, and refreshes on subscription and reconnect', async () => {
    api.get.mockResolvedValue(record(1, 0));
    const { result } = renderHook(() => usePublicStandaloneMatch('broadcast'));
    await waitFor(() => expect(result.current.record?.version).toBe(1));
    const [, change, , subscribed] = api.subscribe.mock.calls[0];
    act(() => change(record(3, 2)));
    act(() => change(record(2, 1)));
    expect(result.current.record?.data.players[0].score).toBe(2);
    api.get.mockResolvedValue(record(4, 1));
    act(() => subscribed());
    await waitFor(() => expect(result.current.record?.version).toBe(4));
    api.get.mockResolvedValue(record(5, 0));
    act(() => window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(result.current.record?.version).toBe(5));
  });

  it('clears the previous channel immediately and ignores late responses', async () => {
    let resolveFirst!: (value: PublicStandaloneRecord) => void;
    api.get.mockImplementation((id: string) => id === 'first'
      ? new Promise((resolve) => { resolveFirst = resolve; })
      : Promise.resolve({ ...record(1, 0), tournamentId: 'second-match' }));
    const { result, rerender } = renderHook(({ id }) => usePublicStandaloneMatch(id), { initialProps: { id: 'first' } });
    rerender({ id: 'second' });
    expect(result.current.record).toBeNull();
    await waitFor(() => expect(result.current.record?.tournamentId).toBe('second-match'));
    await act(async () => resolveFirst(record(9, 2)));
    expect(result.current.record?.tournamentId).toBe('second-match');
  });

  it('reports fetch and realtime failures without exposing a different channel', async () => {
    api.get.mockResolvedValue(record(1, 0));
    const { result } = renderHook(() => usePublicStandaloneMatch('broadcast'));
    await waitFor(() => expect(result.current.record).not.toBeNull());
    act(() => api.subscribe.mock.calls[0][2]('Realtime unavailable'));
    expect(result.current.error).toBe('Realtime unavailable');
    expect(result.current.record?.version).toBe(1);
  });
});
