import { describe, expect, it } from 'vitest';
import { resolvePortalTarget } from './portal';

describe('portal target routing', () => {
  it('uses the dedicated public, directors, and administrator hostnames', () => {
    expect(resolvePortalTarget('watchtdtv.com')).toBe('tdtv');
    expect(resolvePortalTarget('app.watchtdtv.com')).toBe('directors');
    expect(resolvePortalTarget('admin.watchtdtv.com')).toBe('admin');
  });

  it('keeps the existing app as the default and supports explicit builds', () => {
    expect(resolvePortalTarget('promethean-games.github.io')).toBe('app');
    expect(resolvePortalTarget('localhost', 'directors')).toBe('directors');
    expect(resolvePortalTarget('localhost', 'admin')).toBe('admin');
    expect(resolvePortalTarget('localhost', 'invalid')).toBe('app');
  });
});
