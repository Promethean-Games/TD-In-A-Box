import { describe, expect, it } from 'vitest';
import { getBroadcastChannelAccessKey } from './channel';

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
