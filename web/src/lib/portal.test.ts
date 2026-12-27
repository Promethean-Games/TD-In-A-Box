import { describe, expect, it } from 'vitest';
import { resolvePortalTarget, usesPathBasedRouting } from './portal';

describe('portal target routing', () => {
  it('uses the dedicated public, director, administrator, and venue hostnames', () => {
    expect(resolvePortalTarget('watchtdtv.com')).toBe('tdtv');
    expect(resolvePortalTarget('app.watchtdtv.com')).toBe('directors');
    expect(resolvePortalTarget('admin.watchtdtv.com')).toBe('admin');
    expect(resolvePortalTarget('venue.watchtdtv.com')).toBe('venue');
    expect(resolvePortalTarget('TIAB-VENUE.PAGES.DEV')).toBe('app');
  });

  it('keeps the existing app as the default and supports explicit builds', () => {
    expect(resolvePortalTarget('promethean-games.github.io')).toBe('app');
    expect(resolvePortalTarget('localhost', 'directors')).toBe('directors');
    expect(resolvePortalTarget('localhost', 'admin')).toBe('admin');
    expect(resolvePortalTarget('localhost', 'venue')).toBe('venue');
    expect(resolvePortalTarget('localhost', 'invalid')).toBe('app');
  });

  it('uses browser paths for director/admin/venue portals and hashes elsewhere', () => {
    expect(usesPathBasedRouting('app.watchtdtv.com')).toBe(true);
    expect(usesPathBasedRouting('admin.watchtdtv.com')).toBe(true);
    expect(usesPathBasedRouting('venue.watchtdtv.com')).toBe(true);
    expect(usesPathBasedRouting('localhost', 'directors')).toBe(true);
    expect(usesPathBasedRouting('localhost', 'admin')).toBe(true);
    expect(usesPathBasedRouting('localhost', 'venue')).toBe(true);
    expect(usesPathBasedRouting('watchtdtv.com')).toBe(false);
    expect(usesPathBasedRouting('localhost')).toBe(false);
  });
});
