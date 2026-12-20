import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { initialStingerState, ReplayStinger, replayStingerReducer } from './ReplayStinger';

describe('instant replay stinger', () => {
  it('restarts on a new transition and ignores an older animation ending', () => {
    let state = replayStingerReducer(initialStingerState, { type: 'start' });
    expect(state).toEqual({ sequence: 1, active: true });
    state = replayStingerReducer(state, { type: 'finished', sequence: 1 });
    expect(state.active).toBe(false);
    state = replayStingerReducer(state, { type: 'start' });
    expect(state).toEqual({ sequence: 2, active: true });
    expect(replayStingerReducer(state, { type: 'finished', sequence: 1 }).active).toBe(true);
  });

  it('cancels the animation on a channel change or disconnect', () => {
    let state = replayStingerReducer(initialStingerState, { type: 'start' });
    state = replayStingerReducer(state, { type: 'reset' });
    expect(state.active).toBe(false);
  });

  it('uses the supplied image and holds it for three seconds between the sweeps', () => {
    const markup = renderToStaticMarkup(<ReplayStinger state={initialStingerState} onFinish={vi.fn()} />);
    expect(markup).toContain('images/instant-replay-stinger.png');
    const css = readFileSync(new URL('./ReplayStinger.css', import.meta.url), 'utf8');
    expect(css).toContain('replay-stinger-sweep 3440ms');
    const matches = css.match(/([\d.]+)%,\s*([\d.]+)%\s*\{\s*transform:\s*translateX\(0\)/);
    expect(matches).not.toBeNull();
    expect((Number(matches?.[2]) - Number(matches?.[1])) * 3440 / 100).toBeCloseTo(3000, 1);
    expect(css).toContain('translateX(100%)');
    expect(css).toContain('translateX(-100%)');
  });
});
