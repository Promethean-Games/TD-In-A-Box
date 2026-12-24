import { useCallback, useEffect, useRef, useState, type FocusEvent } from 'react';

export function usePlaybackControls() {
  const [visible, setVisible] = useState(true);
  const timer = useRef<number | null>(null);
  const focused = useRef(false);
  const interacting = useRef(false);
  const show = useCallback(() => {
    setVisible(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (!focused.current && !interacting.current) setVisible(false);
    }, 3_000);
  }, []);
  const focus = useCallback(() => {
    focused.current = true;
    show();
  }, [show]);
  const start = useCallback(() => {
    interacting.current = true;
    show();
  }, [show]);
  const blur = useCallback((event: FocusEvent<HTMLElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    focused.current = false;
    show();
  }, [show]);
  useEffect(() => {
    const end = () => {
      if (!interacting.current) return;
      interacting.current = false;
      show();
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    show();
    return () => {
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, [show]);
  return { visible, show, start, focus, blur };
}
