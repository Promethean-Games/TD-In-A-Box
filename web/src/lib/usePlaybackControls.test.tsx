// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePlaybackControls } from './usePlaybackControls';

function Player() {
  const controls = usePlaybackControls();
  return <section aria-label="Player" onPointerMove={controls.show} onPointerDown={controls.start}
    onKeyDownCapture={controls.show} onFocusCapture={controls.focus} onBlurCapture={controls.blur}>
    <div data-testid="controls" style={{ visibility: controls.visible ? 'visible' : 'hidden' }}>
      <button>Pause</button>
    </div>
  </section>;
}
afterEach(() => { cleanup(); vi.useRealTimers(); });
describe('viewer playback controls', () => {
  it('hides after inactivity and restores on pointer or keyboard while retaining focused controls', () => {
    vi.useFakeTimers();
    render(<Player />);
    const player = screen.getByRole('region', { name: 'Player' });
    const controls = screen.getByTestId('controls');
    act(() => vi.advanceTimersByTime(3000));
    expect(controls.style.visibility).toBe('hidden');
    fireEvent.pointerMove(player);
    expect(controls.style.visibility).toBe('visible');
    act(() => vi.advanceTimersByTime(3000));
    fireEvent.pointerDown(player);
    expect(controls.style.visibility).toBe('visible');
    act(() => vi.advanceTimersByTime(4000));
    expect(controls.style.visibility).toBe('visible');
    fireEvent.pointerUp(window);
    const button = screen.getByRole('button', { name: 'Pause' });
    fireEvent.focusIn(button);
    act(() => vi.advanceTimersByTime(4000));
    expect(controls.style.visibility).toBe('visible');
    fireEvent.focusOut(button);
    act(() => vi.advanceTimersByTime(3000));
    expect(controls.style.visibility).toBe('hidden');
    fireEvent.keyDown(player, { key: 'Tab' });
    expect(controls.style.visibility).toBe('visible');
  });
});
