import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBroadcastSoundPlayer } from './broadcastSounds';

describe('broadcast sound effects', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('starts muted, plays the matching assets, and stops audio when replaced or muted', () => {
    const instances: { src: string; pause: ReturnType<typeof vi.fn>; play: ReturnType<typeof vi.fn>; volume: number; onended: (() => void) | null }[] = [];
    vi.stubGlobal('Audio', class {
      src: string;
      pause = vi.fn();
      play = vi.fn().mockResolvedValue(undefined);
      volume = 1;
      onended: (() => void) | null = null;
      constructor(src: string) { this.src = src; instances.push(this); }
    });
    const player = createBroadcastSoundPlayer();
    player.play('start');
    expect(instances).toHaveLength(0);
    player.setMuted(false);
    player.play('start');
    expect(instances[0].src).toContain('sounds/broadcast-start.mp3');
    expect(instances[0].volume).toBe(0.6);
    player.play('camera');
    expect(instances[0].pause).toHaveBeenCalledOnce();
    expect(instances[1].src).toContain('sounds/camera-transition.mp3');
    player.play('replay');
    expect(instances[2].src).toContain('sounds/instant-replay-stinger.mp3');
    player.play('end');
    expect(instances[3].src).toContain('sounds/broadcast-end.mp3');
    player.setMuted(true);
    expect(instances[3].pause).toHaveBeenCalledOnce();
    player.play('end');
    expect(instances).toHaveLength(4);
  });

  it('reports playback failures without throwing', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('Audio', class {
      volume = 1;
      onended = null;
      pause() {}
      play() { return Promise.reject(new Error('blocked')); }
    });
    const player = createBroadcastSoundPlayer();
    player.setMuted(false);
    player.play('replay');
    await Promise.resolve();
    expect(warning).toHaveBeenCalledOnce();
  });
});
