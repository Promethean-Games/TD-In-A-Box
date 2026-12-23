import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StandaloneMatchDetails } from './standaloneMatch';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  endBroadcast: vi.fn(),
  publishBroadcast: vi.fn(),
  goLive: vi.fn(),
  channel: vi.fn(),
  removeChannel: vi.fn()
}));
vi.mock('./supabase', () => ({
  supabase: { rpc: mocks.rpc, channel: mocks.channel, removeChannel: mocks.removeChannel }
}));
vi.mock('./broadcastDirectory', () => ({
  endTdtvBroadcast: mocks.endBroadcast, publishTdtvBroadcast: mocks.publishBroadcast,
  goLiveTdtvBroadcast: mocks.goLive
}));

import {
  createStandaloneMatch, endStandaloneBroadcast, getPublicStandaloneMatch, getStandaloneMatch,
  getOpenStandaloneMatches, getStandaloneMatchHistory, goLiveStandaloneBroadcast, mutateStandaloneMatch, scheduleStandaloneBroadcast,
  subscribeToPublicStandaloneMatch
} from './standaloneMatchApi';

const details: StandaloneMatchDetails = {
  title: '', venue: 'Hall', city: 'Austin', state: 'TX', scheduledStart: '2027-01-01T12:00:00Z',
  gameType: '9-Ball', payout: 'private payout', displayPayout: false, breakFormat: 'WINNER', openingBreaker: 1,
  players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 2 }, { name: 'Bob', comment: '', raceTo: 3 }]
};
const score = { scores: [1, 0], breaker: 0, breakerRevision: 0, winner: null, history: [] };
const stored = { tournamentId: 'tournament', details, score, status: 'IN_PROGRESS', version: 2 };
const publicData = {
  title: 'Alice vs. Bob', venue: 'Hall', city: 'Austin', state: 'TX', scheduledStart: details.scheduledStart,
  gameType: '9-Ball', status: 'IN_PROGRESS', players: [
    { ...details.players[0], score: 1 }, { ...details.players[1], score: 0 }
  ], breaker: 0, winner: null
};

beforeEach(() => { vi.clearAllMocks(); });

describe('standalone match data access', () => {
  it('creates with an explicit idempotency key and validates the server response', async () => {
    mocks.rpc.mockResolvedValue({ data: stored, error: null });
    expect(await createStandaloneMatch('tournament', 'request', details)).toMatchObject(stored);
    expect(mocks.rpc).toHaveBeenCalledWith('create_standalone_match', {
      p_tournament_id: 'tournament', p_request_id: 'request', p_details: details
    });
    await expect(createStandaloneMatch('tournament', 'request', {
      ...details, players: [{ ...details.players[0], raceTo: 12 }, details.players[1]]
    })).rejects.toThrow('between 1 and 11');
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('sends versioned commands and propagates stale and authorization errors', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: stored, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'Match changed elsewhere' } })
      .mockResolvedValueOnce({ data: null, error: { message: 'not found' } });
    await mutateStandaloneMatch('tournament', 'request', 1, { action: 'SCORE', player: 0, delta: 1 });
    expect(mocks.rpc).toHaveBeenCalledWith('mutate_standalone_match', {
      p_tournament_id: 'tournament', p_request_id: 'request', p_expected_version: 1,
      p_command: { action: 'SCORE', player: 0, delta: 1 }
    });
    await expect(mutateStandaloneMatch('tournament', 'retry', 1, { action: 'UNDO' })).rejects.toThrow('changed elsewhere');
    await expect(getStandaloneMatch('tournament')).rejects.toThrow('not found');
  });

  it('rejects malformed responses and strips non-allowlisted public fields', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { ...stored, version: 0 }, error: null })
      .mockResolvedValueOnce({ data: {
        tournamentId: 'tournament', version: 2, data: { ...publicData, payout: 'private payout' }
      }, error: null });
    await expect(getStandaloneMatch('tournament')).rejects.toThrow('invalid');
    const result = await getPublicStandaloneMatch('broadcast');
    expect(result?.data.players[1].raceTo).toBe(3);
    expect(JSON.stringify(result)).not.toContain('private payout');
  });

  it('reads owner history and uses the existing broadcast end service', async () => {
    mocks.rpc.mockResolvedValue({ data: [{
      ...stored, broadcastId: 'broadcast', channelId: 'channel', broadcastStartedAt: null, broadcastEndedAt: null
    }], error: null });
    expect((await getStandaloneMatchHistory())[0].broadcastId).toBe('broadcast');
    mocks.endBroadcast.mockResolvedValue({ status: 'ENDED' });
    expect(await endStandaloneBroadcast('channel', 'broadcast')).toEqual({ status: 'ENDED' });
    expect(mocks.endBroadcast).toHaveBeenCalledWith('channel', 'broadcast');
  });

  it('validates the signed-in director open match list', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [stored], error: null }).mockResolvedValueOnce({ data: null, error: { message: 'not authorized' } });
    expect(await getOpenStandaloneMatches()).toMatchObject([stored]);
    expect(mocks.rpc).toHaveBeenCalledWith('get_my_open_standalone_matches', undefined);
    await expect(getOpenStandaloneMatches()).rejects.toThrow('not authorized');
  });

  it('uses the existing publication pipeline without including payout', async () => {
    mocks.rpc.mockResolvedValue({ data: stored, error: null });
    const match = await getStandaloneMatch('tournament');
    const target = { channelId: 'channel', channelNumber: '1', timeZone: 'UTC' };
    await scheduleStandaloneBroadcast(match, target);
    await goLiveStandaloneBroadcast(match, target);
    const scheduled = mocks.publishBroadcast.mock.calls[0][0];
    expect(scheduled).toMatchObject({
      tournamentId: 'tournament', status: 'SCHEDULED', tournamentName: 'Alice vs. Bob',
      publicInfo: { now: 'Alice vs. Bob', round: 'Match', location: 'Austin, TX' }
    });
    expect(JSON.stringify(scheduled)).not.toContain('private payout');
    expect(mocks.goLive.mock.calls[0][0].status).toBe('LIVE');
    expect(mocks.goLive.mock.calls[0][1]).toEqual({ reuseStandaloneSession: true });
    expect(() => scheduleStandaloneBroadcast({ ...match, status: 'COMPLETED' }, target))
      .toThrow('completed match');
  });

  it('subscribes only to public match projection updates and reports subscription errors', () => {
    let change: ((payload: { eventType: string; new: unknown }) => void) | undefined;
    let state: ((status: string, error?: Error) => void) | undefined;
    const channel = { on: vi.fn(), subscribe: vi.fn() };
    channel.on.mockImplementation((_event, _filter, callback) => { change = callback; return channel; });
    channel.subscribe.mockImplementation((callback) => { state = callback; return channel; });
    mocks.channel.mockReturnValue(channel);
    const onChange = vi.fn();
    const onError = vi.fn();
    const unsubscribe = subscribeToPublicStandaloneMatch('tournament', onChange, onError);
    expect(channel.on).toHaveBeenCalledWith('postgres_changes', {
      event: '*', schema: 'public', table: 'standalone_match_public', filter: 'tournament_id=eq.tournament'
    }, expect.any(Function));
    change?.({ eventType: 'UPDATE', new: { tournament_id: 'tournament', data: publicData, version: 2 } });
    expect(onChange).toHaveBeenCalledWith({ tournamentId: 'tournament', data: publicData, version: 2 });
    state?.('CHANNEL_ERROR', new Error('offline'));
    expect(onError).toHaveBeenCalledWith('offline');
    unsubscribe();
    expect(mocks.removeChannel).toHaveBeenCalledWith(channel);
  });
});
