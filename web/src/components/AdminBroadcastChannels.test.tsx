import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import AdminBroadcastChannels, { filterBroadcastChannels } from './AdminBroadcastChannels';
import type { TdtvBroadcastDirectoryEntry } from '@/lib/broadcastDirectory';

const broadcast: TdtvBroadcastDirectoryEntry = {
  broadcastId: 'broadcast-1',
  relaySessionId: 'session-1',
  tournamentId: 'tournament-1',
  channelId: 'channel-101',
  channelNumber: '101',
  tournamentName: 'Test Tournament',
  venueName: 'Test Venue',
  format: 'Tournament',
  scheduledStart: null,
  cameraAvailable: false,
  timeZone: 'UTC',
  status: 'LIVE',
  publicInfo: {},
  updatedAt: '2026-12-19T12:00:00Z',
  heartbeatAt: '2026-12-19T12:00:00Z'
};

describe('admin broadcast channels', () => {
  it('shows live directory entries even without shared channel records', () => {
    const markup = renderToStaticMarkup(<AdminBroadcastChannels broadcasts={[broadcast]} loaded error="" />);
    expect(markup).toContain('Channel 101');
    expect(markup).toContain('channel-101');
    expect(markup).toContain('Test Tournament');
    expect(markup).toContain('Test Venue');
    expect(markup).toContain('LIVE');
    expect(markup).toContain('separate from shared channel records');
    expect(markup).toContain('Broadcast channel table columns');
    for (const label of ['Channel ID', 'Tournament title', 'Venue', 'Broadcast status', 'Last updated']) {
      expect(markup).toContain(label);
    }
    expect(markup).toMatch(/<button[^>]*disabled[^>]*>Assign channel<\/button>/);
  });

  it('allows assigning a scheduled or standby broadcast', () => {
    for (const status of ['SCHEDULED', 'STANDBY'] as const) {
      const markup = renderToStaticMarkup(<AdminBroadcastChannels broadcasts={[{ ...broadcast, status }]} loaded error="" />);
      expect(markup).toMatch(/<button(?![^>]*disabled)[^>]*>Assign channel<\/button>/);
    }
  });

  it('filters by channel, tournament, venue and broadcast status', () => {
    const standby = { ...broadcast, broadcastId: 'broadcast-2', channelId: 'channel-102', channelNumber: '102', status: 'STANDBY' as const };
    expect(filterBroadcastChannels([broadcast, standby], '  101 ', '')).toEqual([broadcast]);
    expect(filterBroadcastChannels([broadcast, standby], 'test tournament', 'STANDBY')).toEqual([standby]);
    expect(filterBroadcastChannels([broadcast, standby], 'test venue', 'LIVE')).toEqual([broadcast]);
    expect(filterBroadcastChannels([broadcast], 'not found', '')).toEqual([]);
  });

  it('does not present cached directory entries as current when loading fails', () => {
    const markup = renderToStaticMarkup(<AdminBroadcastChannels broadcasts={[broadcast]} loaded={false} error="Permission denied" />);
    expect(markup).toContain('Permission denied');
    expect(markup).not.toContain('Test Tournament');
  });

  it('distinguishes an empty directory from an unavailable directory', () => {
    const empty = renderToStaticMarkup(<AdminBroadcastChannels broadcasts={[]} loaded error="" />);
    const loading = renderToStaticMarkup(<AdminBroadcastChannels broadcasts={[]} loaded={false} error="" />);
    expect(empty).toContain('No broadcast channels match these filters.');
    expect(loading).toContain('Broadcast directory unavailable or loading.');
    expect(loading).not.toContain('No broadcast channels match these filters.');
  });

  it('bounds displayed results and reports pagination', () => {
    const entries = Array.from({ length: 30 }, (_, index) => ({
      ...broadcast, broadcastId: `broadcast-${index}`, channelId: `channel-${index}`, channelNumber: String(index)
    }));
    const markup = renderToStaticMarkup(<AdminBroadcastChannels broadcasts={entries} loaded error="" />);
    expect(markup).toContain('Page 1 of 2');
    expect(markup).toContain('channel-24');
    expect(markup).not.toContain('channel-25');
  });
});
