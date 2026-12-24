import { useEffect, useState } from 'react';
import { getPublicEvent, type PublicEvent } from '@/lib/publicEvent';

export function usePublicEvent(id: string | undefined) {
  const [state, setState] = useState<{ id: string; event: PublicEvent | null; loading: boolean; error: string }>({
    id: '', event: null, loading: true, error: ''
  });
  useEffect(() => {
    if (!id) return;
    let active = true;
    let request = 0;
    const refresh = () => {
      const current = ++request;
      void getPublicEvent(id).then((event) => {
        if (active && current === request) setState({ id, event, loading: false, error: '' });
      }).catch((error: unknown) => {
        if (active && current === request) setState({ id, event: null, loading: false,
          error: error instanceof Error ? error.message : 'Unable to load this event.' });
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [id]);
  return state.id === id ? state : { event: null, loading: Boolean(id), error: '' };
}
