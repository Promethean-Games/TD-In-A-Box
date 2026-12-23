// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestLocalBroadcastMedia } from './broadcastMedia';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('shared local broadcast capture', () => {
  it('preserves tournament camera-only capture constraints', async () => {
    const getUserMedia = vi.fn().mockResolvedValue({});
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    await requestLocalBroadcastMedia({ cameraId: 'camera-1', audio: false });
    expect(getUserMedia).toHaveBeenCalledWith({
      video: { deviceId: { exact: 'camera-1' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 60 } },
      audio: false
    });
  });

  it('requests a selected microphone and propagates permission failures', async () => {
    const getUserMedia = vi.fn().mockRejectedValue(new Error('Permission denied'));
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    await expect(requestLocalBroadcastMedia({ cameraId: 'front', microphoneId: 'mic', audio: true }))
      .rejects.toThrow('Permission denied');
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({
      audio: { deviceId: { exact: 'mic' } }
    }));
  });
});
