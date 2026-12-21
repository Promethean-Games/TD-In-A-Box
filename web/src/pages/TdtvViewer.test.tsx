import { renderToStaticMarkup } from 'react-dom/server';
import { Route, Routes } from 'react-router-dom';
import { StaticRouter } from 'react-router-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TdtvViewer, { ViewerEndedScreen, ViewerMatchOverlay } from './TdtvViewer';
import * as broadcast from '@/lib/broadcast';
import type { BroadcastOverlayFrame, BroadcastPublication } from '@/lib/broadcast';
import { TdtvPlaybackPill } from '@/components/TdtvPlaybackStatus';

describe('TDTV viewer branding', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('uses the supplied animation for the ended screen', () => {
    const markup = renderToStaticMarkup(<ViewerEndedScreen />);
    expect(markup).toContain('images/stream-ended.gif');
    expect(markup).toContain('alt="This stream has ended"');
  });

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
    expect(markup).toContain('Channel 00 - TDTV Lobby');
    expect(markup).toContain('Always-on lobby');
    expect(markup).not.toContain('TDIAB');
    expect(markup.match(/Tournament comments/g)).toHaveLength(1);
    expect(markup).toContain('Comments are only available during live broadcasts');
  });

  it.each(['LIVE', 'STANDBY'] as const)('shows one comments panel for a %s broadcast', (status) => {
    vi.stubGlobal('window', {
      location: { hostname: 'watchtdtv.com' },
      localStorage: { getItem: () => null, setItem: () => undefined }
    });
    const publication: BroadcastPublication = {
      broadcastId: 'broadcast-1',
      channelId: 'channel-1',
      channelNumber: '1',
      channelName: 'Channel 1',
      tournamentId: 'tournament-1',
      tournamentName: 'Tournament',
      status,
      now: '', next: '', venue: '', location: '', format: '', round: '',
      players: [{ id: 'a', name: 'Alice', score: 0 }, { id: 'b', name: 'Bob', score: 0 }],
      cameraId: '', cameraName: '', cameraType: 'WIFI', updatedAt: new Date().toISOString()
    };
    vi.spyOn(broadcast, 'getBroadcastPublicationByChannelId').mockReturnValue(publication);
    const markup = renderToStaticMarkup(
      <StaticRouter location="/channel/channel-1">
        <Routes><Route path="/channel/:channelId" element={<TdtvViewer />} /></Routes>
      </StaticRouter>
    );
    expect(markup.match(/Tournament comments/g)).toHaveLength(1);
    expect(markup).toContain(status === 'LIVE' ? 'Start the conversation.' : 'Comments are available during live broadcasts.');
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

  it('places the status and match label above the players with the race between them', () => {
    const frame: BroadcastOverlayFrame = {
      id: 'match', kind: 'RACE', label: 'Match', durationSeconds: 0, title: '', subtitle: '',
      matchLabel: 'Round 2 • Match 3', raceTo: 2,
      players: [{ id: 'a', name: 'Alice', score: 0 }, { id: 'b', name: 'Bob', score: 0 }]
    };
    const markup = renderToStaticMarkup(
      <ViewerMatchOverlay frame={frame} status={<TdtvPlaybackPill isLobbyChannel={false} isVideoReady={false} isReplay={false} />} />
    );
    expect(markup).toContain('Round 2 • Match 3');
    expect(markup).toContain('WAITING FOR LIVE');
    expect(markup.indexOf('WAITING FOR LIVE')).toBeLessThan(markup.indexOf('Alice'));
    expect(markup).toContain('<span>Race</span><strong>2</strong>');
    expect(markup).toContain('broadcast-lower-third__center');
  });
});
