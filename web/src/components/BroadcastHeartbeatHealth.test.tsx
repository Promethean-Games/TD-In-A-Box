// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BroadcastHeartbeatHealth from './BroadcastHeartbeatHealth';
import type { TdtvBroadcastDirectoryEntry } from '@/lib/broadcastDirectory';

const mocks = vi.hoisted(() => ({ health: vi.fn(), wake: vi.fn(), start: vi.fn() }));
vi.mock('@/lib/broadcastDirectory', () => ({
  getBroadcastHeartbeatHealth: mocks.health,
  reconcileBroadcastHeartbeat: mocks.wake,
  setTdtvBroadcastHeartbeatChannel: mocks.start,
  subscribeToTdtvBroadcastDirectory: () => () => undefined
}));

const publication = { channelId: 'channel', broadcastId: 'broadcast', relaySessionId: 'relay' } as TdtvBroadcastDirectoryEntry;
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

describe('director heartbeat health', () => {
  it('ages acknowledged health from live to unstable to interrupted and retries the same session', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T12:24:37Z'));
    mocks.health.mockReturnValue({ startedAt: Date.now(), lastAcknowledgedAt: Date.now(), failures: 0,
      lastError: null, nextRetryAt: Date.now() + 30000, terminal: false });
    const reconnect = vi.fn();
    render(<BroadcastHeartbeatHealth publication={publication} onReconnect={reconnect} />);
    expect(screen.getByText('LIVE')).toBeTruthy();
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.getByText('CONNECTION UNSTABLE')).toBeTruthy();
    act(() => vi.advanceTimersByTime(30000));
    expect(screen.getByText('BROADCAST INTERRUPTED')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect Broadcast' }));
    expect(mocks.wake).toHaveBeenCalledWith('channel', 'broadcast');
    expect(reconnect).toHaveBeenCalledOnce();
  });

  it('does not reconnect a replaced or ended session', () => {
    mocks.health.mockReturnValue({ startedAt: Date.now(), lastAcknowledgedAt: null, failures: 1,
      lastError: 'Broadcast was replaced or ended.', nextRetryAt: null, terminal: true });
    render(<BroadcastHeartbeatHealth publication={publication} onReconnect={vi.fn()} />);
    expect((screen.getByRole('button', { name: 'Reconnect Broadcast' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
