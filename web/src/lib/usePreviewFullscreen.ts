import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenTarget = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

export function getFullscreenElement(doc: FullscreenDocument): Element | null {
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export async function requestPreviewFullscreen(target: FullscreenTarget): Promise<boolean> {
  const request = target.requestFullscreen ?? target.webkitRequestFullscreen;
  if (!request) return false;
  await request.call(target);
  return true;
}

export async function exitPreviewFullscreen(doc: FullscreenDocument): Promise<void> {
  const exit = doc.exitFullscreen ?? doc.webkitExitFullscreen;
  if (!exit) throw new Error('Fullscreen exit is unavailable.');
  await exit.call(doc);
}

export function usePreviewFullscreen(ref: RefObject<HTMLElement>, active = true) {
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);

  useEffect(() => {
    const sync = () => setNativeFullscreen(Boolean(ref.current && getFullscreenElement(document) === ref.current));
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, [ref]);

  useEffect(() => {
    if (!expanded) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [expanded]);

  useEffect(() => {
    if (active) return;
    setExpanded(false);
    if (ref.current && getFullscreenElement(document) === ref.current) {
      void exitPreviewFullscreen(document).catch(() => setError('Unable to exit fullscreen. Use your browser’s fullscreen controls.'));
    }
  }, [active, ref]);

  const toggle = useCallback(async () => {
    const target = ref.current;
    if (!target || busy.current) return;
    busy.current = true;
    setError('');
    try {
      if (expanded) {
        setExpanded(false);
      } else if (getFullscreenElement(document) === target) {
        await exitPreviewFullscreen(document);
      } else if (getFullscreenElement(document)) {
        setError('Exit the current fullscreen view before expanding this preview.');
      } else {
        try {
          if (!await requestPreviewFullscreen(target)) setExpanded(true);
        } catch {
          setExpanded(true);
        }
      }
    } catch {
      setError('Unable to exit fullscreen. Use your browser’s fullscreen controls.');
    } finally {
      busy.current = false;
    }
  }, [expanded, ref]);

  return { isFullscreen: nativeFullscreen || expanded, expanded, error, toggle };
}
