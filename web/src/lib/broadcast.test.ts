import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createBroadcastPublicationOverlayConfig,
  createDefaultBroadcastRuntimeConfig,
  deriveBroadcastChannelsFromTournaments,
  getBroadcastOverlayFrames,
  getBroadcastChannels,
  getBroadcastPublications,
  getBroadcastPublicationByChannelId,
  getBroadcastRuntimeConfig,
  saveBroadcastPublication,
  saveBroadcastRuntimeConfig,
  type BroadcastPublication
} from './broadcast';
import { DEFAULT_CHANNELS } from './channel';
import { normalizeTournament } from '@/lib/tournament';

const storage = new Map<string, string>();

afterEach(() => {
  storage.clear();
  vi.unstubAllGlobals();
});

function buildPublication(overrides: Partial<BroadcastPublication> = {}): BroadcastPublication {
  return {
    channelId: 'channel-101',
    channelNumber: '101',
    channelName: 'Parlor Room',
    tournamentId: 'tournament-1',
    tournamentName: 'Video test - navigation',
    status: 'LIVE',
    now: 'Video test - navigation',
    next: 'Round 1',
    venue: 'Parlor Room',
    location: 'Parlor Room',
    format: 'Double Elimination',
    round: 'Featured Table',
    players: [
      { id: 'player-1', name: 'Player 1', score: 4 },
      { id: 'player-2', name: 'Player 2', score: 3 }
    ],
    cameraId: 'camera-1',
    cameraName: 'Main Camera',
    cameraType: 'USB',
    streamUrl: 'https://example.com/live.m3u8',
    tableNumber: 1,
    updatedAt: '2026-09-18T22:00:00.000Z',
    ...overrides
  };
}

describe('broadcast overlays', () => {
  it('keeps the lobby while excluding completed local tournaments and cached publications', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value)
      }
    });
    storage.set('tdiab_broadcast_publications', JSON.stringify([buildPublication()]));
    const tournament = normalizeTournament({ id: 'tournament-1', status: 'COMPLETED', name: 'Finished', matches: [], players: [] });
    if (!tournament) throw new Error('Invalid tournament fixture');
    const channels = deriveBroadcastChannelsFromTournaments([tournament]);
    expect(channels.some((channel) => channel.id === 'channel-00-loop' && channel.status === 'LIVE')).toBe(true);
    expect(channels.some((channel) => channel.id === 'channel-101' || channel.id === 'tournament-1')).toBe(false);
  });
  it('builds a fixed match overlay from publication settings', () => {
    const config = createDefaultBroadcastRuntimeConfig();
    config.raceTrackingEnabled = true;
    const publication = buildPublication({
      overlayConfig: createBroadcastPublicationOverlayConfig(config, 'PRO_PLUS'),
      round: 'Round 2 • Match 3',
      raceTo: 2
    });
    const frames = getBroadcastOverlayFrames(publication);

    expect(frames.map((frame) => frame.kind)).toEqual(['RACE']);
    expect(frames[0]?.title).toBe('Round 2 • Match 3');
    expect(frames[0]?.matchLabel).toBe('Round 2 • Match 3');
    expect(frames[0]?.raceTo).toBe(2);
    expect(frames[0]?.players).toEqual(publication.players);
    expect(frames[0]?.showScores).toBe(false);
  });

  it('does not rotate slots for pro local-broadcast tiers', () => {
    const config = createDefaultBroadcastRuntimeConfig();
    const publication = buildPublication({
      overlayConfig: createBroadcastPublicationOverlayConfig(config, 'PRO')
    });

    const frames = getBroadcastOverlayFrames(publication);

    expect(frames.map((frame) => frame.kind)).toEqual(['RACE']);
  });

  it('retains the match lower-third when no overlay snapshot exists', () => {
    const frames = getBroadcastOverlayFrames(buildPublication({ overlayConfig: undefined }));

    expect(frames).toHaveLength(1);
    expect(frames[0]?.kind).toBe('RACE');
    expect(frames[0]?.players?.map((player) => player.name)).toEqual(['Player 1', 'Player 2']);
  });

  it('uses the dedicated public domain for broadcast channel links', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value)
      }
    });
    storage.set('tdiab_broadcast_publications', JSON.stringify([buildPublication()]));

    expect(getBroadcastChannels().find((channel) => channel.id === 'channel-101')?.route).toBe(
      'https://watchtdtv.com/#/tdtv/channel/channel-101'
    );
  });

  it('does not expose local-only publications in the public directory view', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value)
      }
    });
    storage.set('tdiab_broadcast_publications', JSON.stringify([buildPublication()]));

    expect(getBroadcastPublications(true)).toEqual([]);
    expect(getBroadcastPublicationByChannelId('channel-101', true)).toBeNull();
    expect(getBroadcastPublications()).toHaveLength(1);
  });
});

describe('Info channel broadcast assignments', () => {
  it('rejects publication assignments to a channel identified by its entity name', () => {
    const infoChannel = {
      ...DEFAULT_CHANNELS[2],
      id: 'channel-info',
      number: 1789,
      entityName: 'Info'
    };
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value)
      },
      dispatchEvent: () => true
    });
    storage.set('tdiab_channel_registry', JSON.stringify([infoChannel]));
    const existingInfoPublication = buildPublication({
      channelId: infoChannel.id,
      channelName: 'Info'
    });
    storage.set('tdiab_broadcast_publications', JSON.stringify([existingInfoPublication]));

    expect(getBroadcastPublicationByChannelId(infoChannel.id)).toBeNull();
    expect(() => saveBroadcastPublication(buildPublication({
      channelId: infoChannel.id,
      channelName: 'Info'
    }))).toThrow('Info channel');
    expect(storage.get('tdiab_broadcast_publications')).toBe(JSON.stringify([existingInfoPublication]));
  });

  it('does not restore or persist an Info channel runtime destination', () => {
    const infoChannel = {
      ...DEFAULT_CHANNELS[2],
      id: 'channel-info',
      number: 1789,
      entityName: 'Info'
    };
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value)
      }
    });
    storage.set('tdiab_channel_registry', JSON.stringify([infoChannel]));
    storage.set('tdiab_broadcast_runtime_config', JSON.stringify({
      ...createDefaultBroadcastRuntimeConfig(),
      channelId: infoChannel.id
    }));

    expect(getBroadcastRuntimeConfig().channelId).toBe('');
    expect(() => saveBroadcastRuntimeConfig({
      ...createDefaultBroadcastRuntimeConfig(),
      channelId: infoChannel.id
    })).toThrow('Info channel');
  });
});
