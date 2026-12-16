import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getAllowedBroadcastChannelsForUser,
  getBroadcastChannelAccessKey,
  isInfoChannel,
  isInfoChannelName
} from './channel';
import type { AppUser } from './auth';

const storage = new Map<string, string>();

afterEach(() => {
  storage.clear();
  vi.unstubAllGlobals();
});

describe('broadcast channel access key', () => {
  it('stays stable when the same signed-in user is reloaded from storage', () => {
    const storedUser = {
      id: 'td-1',
      role: 'TD' as const,
      tier: 'PRO_PLUS' as const,
      tdProfileId: 'profile-1',
      venueIds: ['venue-1']
    };

    expect(getBroadcastChannelAccessKey({ ...storedUser, venueIds: [...storedUser.venueIds] })).toBe(
      getBroadcastChannelAccessKey({ ...storedUser, venueIds: [...storedUser.venueIds] })
    );
  });

  describe('Info channel identification', () => {
    it('identifies the Info channel by its entity name rather than its channel number', () => {
      expect(isInfoChannel({ entityName: 'Info' })).toBe(true);
      expect(isInfoChannel({ entityName: 'INFO' })).toBe(true);
      expect(isInfoChannel({ entityName: 'TDTV Network' })).toBe(false);
      expect(isInfoChannelName(' Info ')).toBe(true);
    });

    it('excludes the Info channel from broadcast destination options regardless of its number', () => {
      const infoChannel = {
        id: 'channel-info',
        number: 1789,
        type: 'TD',
        status: 'ACTIVE',
        entityType: 'TD',
        entityId: 'td-info-test',
        entityName: 'Info',
        createdAt: '2026-01-01T00:00:00.000Z'
      };
      const tdChannel = {
        ...infoChannel,
        id: 'channel-td-test',
        number: 1790,
        entityName: 'Test TD',
        entityId: 'td-info-test'
      };
      vi.stubGlobal('window', {
        localStorage: {
          getItem: (key: string) => storage.get(key) ?? null,
          setItem: (key: string, value: string) => storage.set(key, value)
        }
      });
      storage.set('tdiab_channel_registry', JSON.stringify([infoChannel, tdChannel]));

      const user: AppUser = {
        id: 'td-info-test',
        name: 'Test TD',
        email: 'td@example.test',
        role: 'TD',
        tier: 'PRO_PLUS',
        status: 'ACTIVE',
        verified: true,
        venueIds: []
      };

      expect(getAllowedBroadcastChannelsForUser(user).map((channel) => channel.id)).toEqual(['channel-td-test']);
    });
  });

  it('changes when a channel-scoping user property changes', () => {
    const user = {
      id: 'td-1',
      role: 'TD' as const,
      tier: 'PRO_PLUS' as const,
      tdProfileId: 'profile-1',
      venueIds: ['venue-1']
    };

    expect(getBroadcastChannelAccessKey({ ...user, tier: 'BASIC' })).not.toBe(getBroadcastChannelAccessKey(user));
    expect(getBroadcastChannelAccessKey({ ...user, venueIds: ['venue-2'] })).not.toBe(getBroadcastChannelAccessKey(user));
  });
});
