import { describe, expect, it, vi } from 'vitest';
import {
  getTdtvPublicChannelUrl,
  openTdtvChannel,
  isStandaloneTdtvSite,
  isTdtvPublicHostname
} from './tdtvDomain';

describe('TDTV public domain', () => {
  it('recognizes only the apex and www hostnames', () => {
    expect(isTdtvPublicHostname('watchtdtv.com')).toBe(true);
    expect(isTdtvPublicHostname('WWW.WATCHTDTV.COM')).toBe(true);
    expect(isTdtvPublicHostname('watchtdtv.com.')).toBe(true);
    expect(isTdtvPublicHostname('promethean-games.github.io')).toBe(false);
    expect(isTdtvPublicHostname('notwatchtdtv.com')).toBe(false);
  });

  it('enables TDTV-only routing for the dedicated build and domain only', () => {
    expect(isStandaloneTdtvSite('localhost')).toBe(false);
    expect(isStandaloneTdtvSite('promethean-games.github.io')).toBe(false);
    expect(isStandaloneTdtvSite('localhost', true)).toBe(true);
    expect(isStandaloneTdtvSite('watchtdtv.com')).toBe(true);
  });

  it('creates canonical public URLs for the lobby and channel deep links', () => {
    expect(getTdtvPublicChannelUrl()).toBe('https://watchtdtv.com/');
    expect(getTdtvPublicChannelUrl('channel-123')).toBe(
      'https://watchtdtv.com/#/tdtv/channel/channel-123'
    );
    expect(getTdtvPublicChannelUrl('table / one')).toBe(
      'https://watchtdtv.com/#/tdtv/channel/table%20%2F%20one'
    );
  });

  it('opens tuned channels in a separate tab without an opener', () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    try {
      openTdtvChannel(getTdtvPublicChannelUrl('channel-123'));
      expect(open).toHaveBeenCalledWith('https://watchtdtv.com/#/tdtv/channel/channel-123', '_blank', 'noopener,noreferrer');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
