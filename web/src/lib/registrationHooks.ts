import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';

export interface SessionUser {
  id: string;
  firstName: string;
  lastName: string;
}

function toSessionUser(user: { id: string; user_metadata?: Record<string, unknown> } | null | undefined): SessionUser | null {
  if (!user) return null;
  const text = (value: unknown) => typeof value === 'string' ? value : '';
  const [first = '', ...rest] = text(user.user_metadata?.name ?? user.user_metadata?.full_name).split(' ');
  return {
    id: user.id,
    firstName: text(user.user_metadata?.first_name) || first,
    lastName: text(user.user_metadata?.last_name) || rest.join(' ')
  };
}

/** undefined while the session is loading; null when signed out. */
export function useSessionUser(): SessionUser | null | undefined {
  const [user, setUser] = useState<SessionUser | null | undefined>(supabase ? undefined : null);
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.auth.getSession().then(({ data }) => { if (active) setUser(toSessionUser(data.session?.user)); });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser((current) => current && current.id === session?.user.id ? current : toSessionUser(session?.user));
    });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, []);
  return user;
}

/** Loads immediately, then polls while the page is visible. */
export function usePolled<T>(load: (() => Promise<T>) | null, intervalMs = 10000) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!load) { setData(undefined); setError(''); return; }
    let active = true;
    const run = () => load().then(
      (value) => { if (active) { setData(value); setError(''); } },
      (failure: unknown) => { if (active) setError(failure instanceof Error ? failure.message : 'Unable to load.'); });
    void run();
    const timer = window.setInterval(() => { if (!document.hidden) void run(); }, intervalMs);
    return () => { active = false; window.clearInterval(timer); };
  }, [load, intervalMs, version]);
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  return { data, error, reload };
}
