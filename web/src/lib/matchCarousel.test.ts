import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCarouselScrollTracker, getCenteredCarouselScrollLeft } from './matchCarousel';

describe('match carousel scrolling', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('ignores programmatic and layout-driven scrolling', () => {
    vi.useFakeTimers();
    const tracker = createCarouselScrollTracker();
    const selectNearest = vi.fn();

    tracker.onScroll(selectNearest);
    vi.advanceTimersByTime(500);
    expect(selectNearest).not.toHaveBeenCalled();
  });

  it('selects the nearest match after a user scroll settles', () => {
    vi.useFakeTimers();
    const tracker = createCarouselScrollTracker();
    const selectNearest = vi.fn();

    tracker.markUserInteraction();
    tracker.onScroll(selectNearest);
    vi.advanceTimersByTime(100);
    tracker.onScroll(selectNearest);
    vi.advanceTimersByTime(119);
    expect(selectNearest).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(selectNearest).toHaveBeenCalledTimes(1);
    tracker.onScroll(selectNearest);
    vi.advanceTimersByTime(500);
    expect(selectNearest).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending scroll selection for an explicit match selection', () => {
    vi.useFakeTimers();
    const tracker = createCarouselScrollTracker();
    const selectNearest = vi.fn();

    tracker.markUserInteraction();
    tracker.onScroll(selectNearest);
    tracker.cancel();
    tracker.onScroll(selectNearest);
    vi.advanceTimersByTime(500);
    expect(selectNearest).not.toHaveBeenCalled();
  });

  it('expires input that does not cause a carousel scroll', () => {
    vi.useFakeTimers();
    const tracker = createCarouselScrollTracker();
    const selectNearest = vi.fn();

    tracker.markUserInteraction();
    vi.advanceTimersByTime(300);
    tracker.onScroll(selectNearest);
    vi.advanceTimersByTime(120);
    expect(selectNearest).not.toHaveBeenCalled();
  });

  it('centers relative to the track rather than the card offset parent', () => {
    expect(getCenteredCarouselScrollLeft(200, 500, 400, 800, 200)).toBe(400);
    expect(getCenteredCarouselScrollLeft(0, 500, 400, 500, 200)).toBe(0);
  });
});
