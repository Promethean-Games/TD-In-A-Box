import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAppRouteUrl } from './appPaths';

describe('application route URLs', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates direct browser paths for director and admin portals', () => {
    vi.stubGlobal('window', {
      location: {
        hostname: 'app.watchtdtv.com',
        origin: 'https://app.watchtdtv.com'
      }
    });

    expect(getAppRouteUrl('/tournament/example'))
      .toBe('https://app.watchtdtv.com/tournament/example');
  });

  it('preserves hash-based route URLs for the existing viewer', () => {
    vi.stubGlobal('window', {
      location: {
        hostname: 'watchtdtv.com',
        origin: 'https://watchtdtv.com'
      }
    });

    expect(getAppRouteUrl('/tdtv/channel/123'))
      .toBe('https://watchtdtv.com/#/tdtv/channel/123');
  });
});
