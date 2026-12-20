import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseRemoteCameraStatus, sendBrowserCameraStatus } from './remoteCameraStatus';

class StatusChannel extends EventTarget {
  readyState = 'open';
  send = vi.fn();
}

describe('phone camera device status', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('accepts only valid battery and Wi-Fi levels', () => {
    expect(parseRemoteCameraStatus('{"batteryPercent":0,"wifiSignalLevel":4}')).toEqual({ batteryPercent: 0, wifiSignalLevel: 4 });
    expect(parseRemoteCameraStatus('{"batteryPercent":null,"wifiSignalLevel":null}')).toEqual({ batteryPercent: null, wifiSignalLevel: null });
    expect(parseRemoteCameraStatus('{"batteryPercent":101,"wifiSignalLevel":4}')).toBeNull();
    expect(parseRemoteCameraStatus('{"batteryPercent":20,"wifiSignalLevel":-1}')).toBeNull();
    expect(parseRemoteCameraStatus('invalid')).toBeNull();
  });

  it('sends and updates browser battery without inventing Wi-Fi signal strength', async () => {
    const battery = Object.assign(new EventTarget(), { level: 0.53 });
    vi.stubGlobal('navigator', { getBattery: () => Promise.resolve(battery) });
    const channel = new StatusChannel();
    sendBrowserCameraStatus(channel as unknown as RTCDataChannel);
    await Promise.resolve();
    expect(channel.send.mock.calls.map(([message]) => JSON.parse(message))).toEqual([
      { batteryPercent: null, wifiSignalLevel: null },
      { batteryPercent: 53, wifiSignalLevel: null }
    ]);
    battery.level = 0.52;
    battery.dispatchEvent(new Event('levelchange'));
    expect(JSON.parse(channel.send.mock.calls[2][0])).toEqual({ batteryPercent: 52, wifiSignalLevel: null });
    channel.dispatchEvent(new Event('close'));
    battery.dispatchEvent(new Event('levelchange'));
    expect(channel.send).toHaveBeenCalledTimes(3);
  });

  it('leaves status unavailable when the battery API is unsupported', () => {
    vi.stubGlobal('navigator', {});
    const channel = new StatusChannel();
    sendBrowserCameraStatus(channel as unknown as RTCDataChannel);
    expect(JSON.parse(channel.send.mock.calls[0][0])).toEqual({ batteryPercent: null, wifiSignalLevel: null });
  });
});
