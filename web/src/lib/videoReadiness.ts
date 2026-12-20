import { useEffect, useState } from 'react';

export const VIDEO_STALL_TIMEOUT_MS = 3000;

export function createVideoReadiness(onChange: (ready: boolean) => void) {
  let ready = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cancelWaiting = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const setReady = (next: boolean) => {
    if (ready === next) return;
    ready = next;
    onChange(next);
  };

  return {
    playing: () => {
      cancelWaiting();
      setReady(true);
    },
    waiting: () => {
      if (!ready || timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        setReady(false);
      }, VIDEO_STALL_TIMEOUT_MS);
    },
    unavailable: () => {
      cancelWaiting();
      setReady(false);
    },
    dispose: cancelWaiting
  };
}

export function useVideoReadiness() {
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [readiness] = useState(() => createVideoReadiness(setIsVideoReady));
  useEffect(() => () => readiness.dispose(), [readiness]);
  return { isVideoReady, readiness };
}
