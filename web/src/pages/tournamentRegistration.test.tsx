// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { selectsBrowserRouter } from '../App';
import NotificationEnrollment from '../components/NotificationEnrollment';
import { deriveNotificationState } from '../lib/accountPush';
import { canJoin, joinPath, publicUrl, safeReturnPath, signInPath } from '../lib/registration';
import { reconcileRoster } from '../lib/rosterReconcile';
import { normalizePlayer } from '../lib/tournament';
import JoinTournament from './JoinTournament';
import { summarizeHistory } from './MyTournaments';

const rpc = vi.hoisted(() => vi.fn());
const session = vi.hoisted(() => ({ user: null as null | { id: string; user_metadata: Record<string, string> } }));

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    rpc,
    auth: {
      getSession: async () => ({ data: { session: session.user ? { user: session.user } : null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } })
    }
  }
}));

const card = {
  code: 'ABCD1234', name: 'Friday Nine Ball', venueName: 'The Parlor Room', venueSlug: 'parlor', city: 'Austin', state: 'TX',
  date: '2027-01-08', startAt: null, opensAt: null, entryFee: 10, game: '9-Ball', format: 'DOUBLE', winnersRaceTo: 3,
  losersRaceTo: 2, registered: 4, capacity: 16, registrationState: 'OPEN', directorName: 'Dana', directorSlug: 'dana',
  rules: null, bracketAvailable: false, liveChannelId: null
};

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

beforeEach(() => {
  session.user = null;
  rpc.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('shared links and redirects', () => {
  it('builds public links with no credentials', () => {
    expect(publicUrl(joinPath('ABCD1234'))).toBe('https://watchtdtv.com/join/ABCD1234');
  });

  it('accepts only same-site return paths', () => {
    expect(safeReturnPath('/join/ABCD1234?intent=join')).toBe('/join/ABCD1234?intent=join');
    for (const unsafe of ['https://evil.test', '//evil.test', '/\\evil.test', 'javascript:alert(1)', undefined]) {
      expect(safeReturnPath(unsafe)).toBeNull();
    }
    expect(signInPath('/join/ABCD1234', true)).toBe('/viewer-login?mode=register&returnTo=%2Fjoin%2FABCD1234');
  });

  it('uses the browser router for shared links on the public site', () => {
    for (const path of ['/join/ABCD1234', '/venue/parlor', '/director/dana', '/my-tournaments']) {
      expect(selectsBrowserRouter('tdtv', path)).toBe(true);
    }
  });

  it('allows joining only while open or waitlisting', () => {
    expect(canJoin('OPEN')).toBe(true);
    expect(canJoin('WAITLIST')).toBe(true);
    for (const state of ['FULL', 'CLOSED', 'ADVANCE', 'IN_PROGRESS', 'COMPLETED', 'CANCELED'] as const) {
      expect(canJoin(state)).toBe(false);
    }
  });

  it('sends a signed-out player to sign in and keeps the tournament', async () => {
    rpc.mockImplementation(async (name: string) => ({ data: name === 'get_public_tournament' ? card : null, error: null }));
    render(
      <MemoryRouter initialEntries={['/join/abcd1234']}>
        <Routes>
          <Route path="/join/:code" element={<JoinTournament />} />
          <Route path="/viewer-login" element={<Where />} />
        </Routes>
      </MemoryRouter>
    );
    const join = await screen.findByRole('button', { name: 'Join Tournament' });
    expect(screen.getByRole('button', { name: 'View Bracket' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Watch Live' })).toBeTruthy();
    expect(screen.getByRole('button', { name: "I'm Already Registered" })).toBeTruthy();
    fireEvent.click(join);
    expect(screen.getByTestId('where').textContent)
      .toBe('/viewer-login?mode=register&returnTo=%2Fjoin%2FABCD1234%3Fintent%3Djoin');
    expect(rpc.mock.calls.map((call) => call[0])).not.toContain('register_for_tournament');
  });
});

describe('notification enrollment', () => {
  it('derives each player-facing state', () => {
    const base = { choice: 'ENABLED', device: 'active', supported: true, permission: 'granted', subscribed: true } as const;
    expect(deriveNotificationState(base)).toBe('enabled');
    expect(deriveNotificationState({ ...base, choice: 'DECLINED' })).toBe('disabled');
    expect(deriveNotificationState({ ...base, supported: false })).toBe('unsupported');
    expect(deriveNotificationState({ ...base, permission: 'denied' })).toBe('denied');
    expect(deriveNotificationState({ ...base, device: 'expired' })).toBe('expired');
    expect(deriveNotificationState({ ...base, subscribed: false })).toBe('incomplete');
  });

  it('shows the exact prompt and declines without requesting permission', async () => {
    const requestPermission = vi.fn();
    vi.stubGlobal('Notification', { permission: 'default', requestPermission });
    let choice: string | null = null;
    rpc.mockImplementation(async (name: string) => {
      if (name === 'set_notification_choice') choice = 'DECLINED';
      return { data: { choice, devices: 0, device: null }, error: null };
    });
    render(<NotificationEnrollment userId="user-1" code="ABCD1234" />);
    expect(await screen.findByRole('heading', { name: 'Never miss your match!' })).toBeTruthy();
    expect(screen.getByText("Receive notifications when you're on deck, assigned a table, or needed by the tournament director.")).toBeTruthy();
    expect(screen.queryByText(/maybe later/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: "I don't want to be notified" }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Never miss your match!' })).toBeNull());
    expect(rpc).toHaveBeenCalledWith('set_notification_choice', { p_choice: 'DECLINED' });
    expect(requestPermission).not.toHaveBeenCalled();
  });
});

describe('roster and history', () => {
  const player = (id: string, name: string, order: number) =>
    normalizePlayer({ id, displayName: name, entryOrder: order, seed: order, identityMode: 'LOCAL_ONLY' }, order);
  const entry = (playerId: string, name: string, status: 'CONFIRMED' | 'PENDING' | 'REMOVED' | null) =>
    ({ playerId, name, status, paymentStatus: 'UNPAID' as const, linked: false, notifications: 'no_account' as const, lastAlert: null, acknowledged: false });

  it('adds only confirmed registrations and keeps walk-ins', () => {
    const result = reconcileRoster([player('w', 'Walk In', 1)],
      [entry('w', 'Walk In', null), entry('a', 'Ann Lee', 'CONFIRMED'), entry('b', 'Bo Ray', 'PENDING')], new Set());
    expect(result.players.map((item) => item.id)).toEqual(['w', 'a']);
  });

  it('removes unconfirmed entries without undoing a local removal', () => {
    const removed = reconcileRoster([player('a', 'Ann Lee', 1)], [entry('a', 'Ann Lee', 'REMOVED')], new Set(['a']));
    expect(removed.players).toEqual([]);
    const local = reconcileRoster([], [entry('a', 'Ann Lee', 'CONFIRMED')], new Set(['a']));
    expect(local.changed).toBe(false);
  });

  it('summarizes match and head-to-head records', () => {
    const summary = summarizeHistory({ favorites: [], tournaments: [{
      code: 'A', name: 'A', date: null, state: 'COMPLETED', registrationStatus: 'CONFIRMED', finish: 1,
      matches: [{ won: true, score: '3-1', opponent: 'Bo' }, { won: false, score: null, opponent: 'Bo' }]
    }] });
    expect(summary).toEqual({ wins: 1, losses: 1, headToHead: [['Bo', { wins: 1, losses: 1 }]] });
  });
});
