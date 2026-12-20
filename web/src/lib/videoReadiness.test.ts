import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVideoReadiness, VIDEO_STALL_TIMEOUT_MS } from './videoReadiness';

describe('live video readiness', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the previous frame visible during a brief camera handoff', () => {
    const onChange = vi.fn();
    const readiness = createVideoReadiness(onChange);
    readiness.playing();
    readiness.waiting();
    vi.advanceTimersByTime(VIDEO_STALL_TIMEOUT_MS - 1);
    expect(onChange.mock.calls).toEqual([[true]]);

    readiness.playing();
    vi.advanceTimersByTime(VIDEO_STALL_TIMEOUT_MS);
    expect(onChange.mock.calls).toEqual([[true]]);
  });

  it('shows the fallback after a sustained stall and recovers when playback resumes', () => {
    const onChange = vi.fn();
    const readiness = createVideoReadiness(onChange);
    readiness.waiting();
    expect(vi.getTimerCount()).toBe(0);
    readiness.playing();
    readiness.waiting();
    vi.advanceTimersByTime(1000);
    readiness.waiting();
    vi.advanceTimersByTime(VIDEO_STALL_TIMEOUT_MS - 1000);
    expect(onChange.mock.calls).toEqual([[true], [false]]);
    readiness.playing();
    expect(onChange.mock.calls).toEqual([[true], [false], [true]]);
  });

  it('clears pending waits immediately when a feed fails or changes', () => {
    const onChange = vi.fn();
    const readiness = createVideoReadiness(onChange);
    readiness.playing();
    readiness.waiting();
    readiness.unavailable();
    readiness.playing();
    vi.advanceTimersByTime(VIDEO_STALL_TIMEOUT_MS);
    expect(onChange.mock.calls).toEqual([[true], [false], [true]]);
  });

  it('cancels the stall timer on unmount', () => {
    const onChange = vi.fn();
    const readiness = createVideoReadiness(onChange);
    readiness.playing();
    readiness.waiting();
    readiness.dispose();
    vi.advanceTimersByTime(VIDEO_STALL_TIMEOUT_MS);
    expect(onChange.mock.calls).toEqual([[true]]);
  });
});
