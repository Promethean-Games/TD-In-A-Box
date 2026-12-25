// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BroadcastHeartbeat } from './broadcastHeartbeat';

describe('broadcast heartbeat', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-25T12:24:37Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('sends immediately, retries with backoff and wakes on browser recovery', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('network token=secret')).mockResolvedValue(undefined);
    const heartbeat = new BroadcastHeartbeat(send, vi.fn());
    heartbeat.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(heartbeat.health.failures).toBe(1);
    expect(heartbeat.health.lastError).not.toContain('secret');
    expect(heartbeat.health.nextRetryAt).toBe(Date.now() + 2000);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(heartbeat.health.failures).toBe(0);
    expect(heartbeat.health.lastAcknowledgedAt).toBe(Date.now());
    await vi.advanceTimersByTimeAsync(30_000);
    expect(send).toHaveBeenCalledTimes(3);
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(5);
    heartbeat.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(5);
  });

  it('serializes recovery requests and ignores completion after termination', async () => {
    let resolve!: () => void;
    const send = vi.fn(() => new Promise<void>((done) => { resolve = done; }));
    const heartbeat = new BroadcastHeartbeat(send, vi.fn());
    heartbeat.start();
    heartbeat.wake();
    window.dispatchEvent(new Event('focus'));
    expect(send).toHaveBeenCalledTimes(1);
    heartbeat.stop();
    resolve();
    await Promise.resolve();
    expect(heartbeat.health.lastAcknowledgedAt).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not retry a replaced or ended session', async () => {
    const send = vi.fn().mockRejectedValue(new Error('This live broadcast was replaced or ended.'));
    const heartbeat = new BroadcastHeartbeat(send, vi.fn());
    heartbeat.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(heartbeat.health.terminal).toBe(true);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(send).toHaveBeenCalledTimes(1);
    heartbeat.stop();
  });

  it('recovers after a delayed background timer without overlapping requests', async () => {
    let resolve!: () => void;
    const send = vi.fn().mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => new Promise<void>((done) => { resolve = done; }))
      .mockResolvedValue(undefined);
    const heartbeat = new BroadcastHeartbeat(send, vi.fn());
    heartbeat.start();
    await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(Date.now() + 120_000);
    window.dispatchEvent(new Event('focus'));
    heartbeat.wake();
    expect(send).toHaveBeenCalledTimes(2);
    resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(3);
    expect(heartbeat.health.lastAcknowledgedAt).toBe(Date.now());
    heartbeat.stop();
  });
});
