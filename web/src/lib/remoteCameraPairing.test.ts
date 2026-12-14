import { describe, expect, it } from 'vitest';
import { getNextRemotePhoneCameraIndex, MAX_REMOTE_PHONE_CAMERAS } from './remoteCameraPairing';

describe('remote phone camera slots', () => {
  it('allocates up to three unique camera slots and reuses a released slot', () => {
    const first = getNextRemotePhoneCameraIndex([]);
    const second = getNextRemotePhoneCameraIndex(['remote-phone-1']);
    const third = getNextRemotePhoneCameraIndex(['remote-phone-1', 'remote-phone-2']);

    expect([first, second, third]).toEqual([1, 2, 3]);
    expect(getNextRemotePhoneCameraIndex(['remote-phone-1', 'remote-phone-2', 'remote-phone-3'])).toBeNull();
    expect(getNextRemotePhoneCameraIndex(['remote-phone-1', 'remote-phone-3'])).toBe(2);
    expect(MAX_REMOTE_PHONE_CAMERAS).toBe(3);
  });
});
