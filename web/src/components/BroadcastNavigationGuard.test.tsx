// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, Link, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BroadcastNavigationGuard from './BroadcastNavigationGuard';
import LegacyMatchRedirect from '@/pages/LegacyMatchRedirect';

beforeEach(() => {
  vi.stubGlobal('Request', class {
    url: string;
    signal?: AbortSignal;
    method = 'GET';
    constructor(url: string, init?: RequestInit) { this.url = url; this.signal = init?.signal ?? undefined; }
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('broadcast navigation', () => {
  it('allows inactive broadcasts to navigate without a warning', async () => {
    const end = vi.fn();
    const router = createMemoryRouter([
      { path: '/event', element: <><BroadcastNavigationGuard active={false} endBroadcast={end} /><Link to="/">Dashboard</Link></> },
      { path: '/', element: <p>Dashboard destination</p> }
    ], { initialEntries: ['/event'] });
    render(<RouterProvider router={router} />);
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
    await userEvent.click(screen.getByRole('link', { name: 'Dashboard' }));
    expect(await screen.findByText('Dashboard destination')).toBeTruthy();
    expect(end).not.toHaveBeenCalled();
  });

  it('redirects legacy match links to tournament management and preserves query parameters', async () => {
    const router = createMemoryRouter([
      { path: '/match/:id', element: <LegacyMatchRedirect /> },
      { path: '/tournament/:id', element: <p>Tournament hub</p> }
    ], { initialEntries: ['/match/match-1?prepare=1'] });
    render(<RouterProvider router={router} />);
    expect(await screen.findByText('Tournament hub')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/tournament/match-1');
    expect(new URLSearchParams(router.state.location.search).get('standalone')).toBe('1');
    expect(new URLSearchParams(router.state.location.search).get('prepare')).toBe('1');
  });
});
