// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import WebrtcDiagnosticsPanel from './WebrtcDiagnosticsPanel';
import { initialRelayHealth } from '@/lib/relayHealth';

afterEach(cleanup);

it('shows collapsible director and viewer runtime statistics', () => {
  const health = { ...initialRelayHealth(), signaling: 'SUBSCRIBED', bytes: 512, frames: 8,
    turn: 'Credentials received', requests: 2, peers: 1, offer: 'Sent', answer: 'Received and applied' };
  const { rerender } = render(<WebrtcDiagnosticsPanel value={health} role="director" />);
  expect(screen.getByText('WebRTC diagnostics').closest('details')?.open).toBe(false);
  expect(screen.getByText('Viewer requests received: 2')).toBeTruthy();
  expect(screen.getByText('Video bytes sent (all active peers): 512')).toBeTruthy();
  rerender(<WebrtcDiagnosticsPanel value={health} role="viewer" playback="Blocked by browser" />);
  expect(screen.getByText('Video bytes received: 512')).toBeTruthy();
  expect(screen.getByText('Frames decoded: 8')).toBeTruthy();
  expect(screen.getByText('Playback: Blocked by browser')).toBeTruthy();
});
