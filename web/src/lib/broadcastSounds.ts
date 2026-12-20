import { useCallback, useEffect, useRef } from 'react';
import { getPublicAssetPath } from '@/lib/appPaths';

export type BroadcastSound = 'start' | 'end' | 'camera' | 'replay';

const SOUND_FILES: Record<BroadcastSound, string> = {
  start: 'sounds/broadcast-start.mp3',
  end: 'sounds/broadcast-end.mp3',
  camera: 'sounds/camera-transition.mp3',
  replay: 'sounds/instant-replay-stinger.mp3'
};

export function createBroadcastSoundPlayer() {
  let muted = true;
  let current: HTMLAudioElement | null = null;
  const stop = () => {
    current?.pause();
    current = null;
  };
  const play = (sound: BroadcastSound) => {
    if (muted || typeof Audio === 'undefined') return;
    stop();
    const audio = new Audio(getPublicAssetPath(SOUND_FILES[sound]));
    current = audio;
    audio.volume = 0.6;
    audio.onended = () => {
      if (current === audio) current = null;
    };
    void audio.play().catch((error: unknown) => {
      if (current === audio) current = null;
      console.warn('Unable to play broadcast sound; the browser may require interaction.', error);
    });
  };
  return {
    play,
    setMuted: (value: boolean) => {
      muted = value;
      if (muted) stop();
    },
    stop
  };
}

export function useBroadcastSounds(muted: boolean) {
  const player = useRef<ReturnType<typeof createBroadcastSoundPlayer> | null>(null);
  if (!player.current) player.current = createBroadcastSoundPlayer();
  useEffect(() => {
    player.current?.setMuted(muted);
  }, [muted]);
  useEffect(() => () => player.current?.stop(), []);
  return useCallback((sound: BroadcastSound) => player.current?.play(sound), []);
}
