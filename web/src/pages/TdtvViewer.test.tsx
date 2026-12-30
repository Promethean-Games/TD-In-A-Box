import { renderToStaticMarkup } from 'react-dom/server';
import { Route, Routes } from 'react-router-dom';
import { StaticRouter } from 'react-router-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TdtvViewer, { ViewerEndedScreen, ViewerMatchOverlay } from './TdtvViewer';
import * as broadcast from '@/lib/broadcast';
import * as directory from '@/lib/broadcastDirectory';
import type { BroadcastChannel, BroadcastOverlayFrame, BroadcastPublication } from '@/lib/broadcast';
import type { TdtvBroadcastDirectoryEntry } from '@/lib/broadcastDirectory';
import { TdtvPlaybackPill } from '@/components/TdtvPlaybackStatus';
import * as standaloneMatch from '@/lib/usePublicStandaloneMatch';

describe('TDTV viewer branding', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('uses the supplied animation for the ended screen', () => {
    const markup = renderToStaticMarkup(<ViewerEndedScreen />);
    expect(markup).toContain('images/stream-ended.gif');
    expect(markup).toContain('alt="This stream has ended"');
  });

  it('shows a standalone final score and hides bracket and next-match information', () => {
    vi.stubGlobal('window', {
      location: { hostname: 'watchtdtv.com' },
      localStorage: { getItem: () => null, setItem: () => undefined }
    });
    vi.spyOn(standaloneMatch, 'usePublicStandaloneMatch').mockReturnValue({
      error: '', record: { tournamentId: 'match', version: 3, data: {
        title: 'Alice vs. Bob', venue: 'Hall', city: '', state: '', scheduledStart: '2027-01-01T12:00:00Z',
        gameType: '9-Ball', status: 'COMPLETED', breaker: 1, winner: 0,
        players: [{ name: 'Alice', comment: '', raceTo: 7, score: 7 },
          { name: 'Bob', comment: '', raceTo: 9, score: 6 }]
      } }
    });
    const markup = renderToStaticMarkup(
      <StaticRouter location="/channel/match-channel">
        <Routes><Route path="/channel/:channelId" element={<TdtvViewer />} /></Routes>
      </StaticRouter>
    );
    expect(markup).toContain('>FINAL<');
    expect(markup).toContain('>Alice<');
    expect(markup).toContain('aria-label="Alice winner"');
    expect(markup).not.toContain('MATCH · FINAL');
    expect(markup).toContain('Bob score 6');
    expect(markup).not.toContain('Tournament Bracket');
    expect(markup).not.toContain('viewer-info-next');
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

  it('places the responsive location 08 advertisement after comments with a secure new-tab link', () => {
    vi.stubGlobal('window', {
      location: { hostname: 'watchtdtv.com' },
      localStorage: { getItem: () => null, setItem: () => undefined }
    });
    const markup = renderToStaticMarkup(<StaticRouter location="/"><TdtvViewer /></StaticRouter>);
    expect(markup).toContain('href="https://play.google.com/store/apps/details?id=com.parforthecourse.app"');
    expect(markup).toContain('target="_blank" rel="noopener noreferrer"');
    expect(markup).toContain('media="(max-width: 600px)"');
    expect(markup).toContain('images/par-for-the-course-mobile.png');
    expect(markup).toContain('images/par-for-the-course-desktop.png');
    expect(markup.indexOf('Tournament comments')).toBeLessThan(markup.indexOf('class="viewer-ad-08"'));
    expect(markup.indexOf('class="viewer-ad-08"')).toBeLessThan(markup.indexOf('class="viewer-info"'));
    expect(markup.match(/class="viewer-ad-08"/g)).toHaveLength(1);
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

  it('lists only live channels with detected cameras alongside the lobby', () => {
    vi.stubGlobal('window', {
      location: { hostname: 'watchtdtv.com' },
      localStorage: { getItem: () => null, setItem: () => undefined }
    });
    const channel = (id: string, name: string, status: BroadcastChannel['status']): BroadcastChannel => ({
      id, number: '01', name, status, now: name, next: '', route: `/tdtv/channel/${id}`,
      venue: '', location: '', format: '', round: '', watching: 0,
      players: [{ id: '', name: '', score: 0 }, { id: '', name: '', score: 0 }]
    });
    vi.spyOn(broadcast, 'deriveBroadcastChannelsFromTournaments').mockReturnValue([
      channel(broadcast.TDTV_LOOP_CHANNEL_ID, 'Lobby', 'LIVE'),
      channel('live', 'Live with Camera', 'LIVE'),
      channel('no-camera', 'Live without Camera', 'LIVE'),
      channel('standby', 'Standby Event', 'STANDBY'),
      channel('scheduled', 'Scheduled Event', 'UP_NEXT'),
      channel('unpublished', 'Unpublished Event', 'LIVE')
    ]);
    vi.spyOn(directory, 'getTdtvBroadcastByChannelId').mockImplementation((id) => {
      if (id !== 'live' && id !== 'no-camera') return null;
      return { status: 'LIVE', cameraAvailable: id === 'live' } as TdtvBroadcastDirectoryEntry;
    });
    const markup = renderToStaticMarkup(<StaticRouter location="/"><TdtvViewer /></StaticRouter>);
    const schedule = markup.split('aria-label="Tournament schedule"')[1];
    expect(schedule).toContain('Channel 00 - TDTV Lobby');
    expect(schedule).toContain('Live with Camera');
    expect(schedule).not.toContain('Live without Camera');
    expect(schedule).not.toContain('Standby Event');
    expect(schedule).not.toContain('Scheduled Event');
    expect(schedule).not.toContain('Unpublished Event');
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
    expect(markup).toContain('<span>Race to</span><strong>2</strong>');
    expect(markup).toContain('broadcast-lower-third__center');
  });
});
