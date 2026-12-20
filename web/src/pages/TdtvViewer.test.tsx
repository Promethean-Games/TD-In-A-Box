import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TdtvViewer, { ViewerMatchOverlay } from './TdtvViewer';
import type { BroadcastOverlayFrame } from '@/lib/broadcast';

describe('TDTV viewer branding', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('displays the supplied TDTV and Promethean logos and subheader', () => {
    vi.stubGlobal('window', {
      location: { hostname: 'watchtdtv.com' },
      localStorage: { getItem: () => null, setItem: () => undefined }
    });

    const markup = renderToStaticMarkup(
      <StaticRouter location="/"><TdtvViewer /></StaticRouter>
    );
    expect(markup).toContain('images/tdtv-header-logo.png');
    expect(markup).toContain('images/promethean-header-logo.png');
    expect(markup).toContain('Live Billiards Tournaments');
    expect(markup).not.toContain('TDIAB');
  });
});

describe('viewer match overlay', () => {
  it('shows only the matchup, even for an older frame containing a title and scores', () => {
    const frame: BroadcastOverlayFrame = {
      id: 'match', kind: 'RACE', label: 'Match', durationSeconds: 0, title: 'Sunday 10 Ball',
      subtitle: 'Parlor Room', players: [{ id: 'a', name: 'Alice', score: 9 }, { id: 'b', name: 'Bob', score: 8 }],
      showScores: true
    };
    const markup = renderToStaticMarkup(<ViewerMatchOverlay frame={frame} />);
    expect(markup).toContain('Alice');
    expect(markup).toContain('Bob');
    expect(markup).not.toContain('Sunday 10 Ball');
    expect(markup).not.toContain('Parlor Room');
    expect(markup).not.toContain('>9<');
    expect(markup).not.toContain('>8<');
  });

  it('shows a pending state instead of the tournament title when no matchup is received', () => {
    expect(renderToStaticMarkup(<ViewerMatchOverlay frame={null} />)).toContain('Matchup pending');
  });

  it('shows a pending state for an unassigned table', () => {
    const frame: BroadcastOverlayFrame = {
      id: 'open', kind: 'RACE', label: 'Match', durationSeconds: 0, title: 'Tournament',
      subtitle: '', players: [{ id: '', name: 'Open table', score: 0 }, { id: '', name: 'Open table', score: 0 }]
    };
    const markup = renderToStaticMarkup(<ViewerMatchOverlay frame={frame} />);
    expect(markup).toContain('Matchup pending');
    expect(markup).not.toContain('Open table');
    expect(markup).not.toContain('Tournament');
  });
});
