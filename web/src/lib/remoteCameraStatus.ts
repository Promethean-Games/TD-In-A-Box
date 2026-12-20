export const REMOTE_CAMERA_STATUS_CHANNEL = 'camera-status';

export interface RemoteCameraStatus {
  batteryPercent: number | null;
  wifiSignalLevel: number | null;
}

interface BatteryStatus extends EventTarget {
  level: number;
}

type BatteryNavigator = Navigator & {
  getBattery?: () => Promise<BatteryStatus>;
};

export function parseRemoteCameraStatus(data: unknown): RemoteCameraStatus | null {
  if (typeof data !== 'string' || data.length > 256) return null;
  try {
    const value: unknown = JSON.parse(data);
    if (!value || typeof value !== 'object') return null;
    const status = value as Record<string, unknown>;
    if (!(status.batteryPercent === null || (typeof status.batteryPercent === 'number' &&
      Number.isInteger(status.batteryPercent) && status.batteryPercent >= 0 && status.batteryPercent <= 100)) ||
      !(status.wifiSignalLevel === null || (typeof status.wifiSignalLevel === 'number' &&
        Number.isInteger(status.wifiSignalLevel) && status.wifiSignalLevel >= 0 && status.wifiSignalLevel <= 4))) return null;
    return { batteryPercent: status.batteryPercent, wifiSignalLevel: status.wifiSignalLevel };
  } catch {
    return null;
  }
}

export function sendBrowserCameraStatus(channel: RTCDataChannel): void {
  let battery: BatteryStatus | null = null;
  let stopped = false;
  const send = () => {
    if (channel.readyState !== 'open') return;
    const level = battery?.level;
    const batteryPercent = typeof level === 'number' && Number.isFinite(level) && level >= 0 && level <= 1
      ? Math.round(level * 100) : null;
    try {
      channel.send(JSON.stringify({ batteryPercent, wifiSignalLevel: null }));
    } catch (error) {
      console.error('Unable to send phone camera status.', error);
    }
  };
  const cleanup = () => {
    stopped = true;
    battery?.removeEventListener('levelchange', send);
  };
  channel.addEventListener('close', cleanup, { once: true });
  send();
  const getBattery = (navigator as BatteryNavigator).getBattery;
  if (getBattery) {
    void getBattery.call(navigator).then((result) => {
      if (stopped) return;
      battery = result;
      battery.addEventListener('levelchange', send);
      send();
    }).catch((error: unknown) => console.warn('Phone battery status is unavailable.', error));
  }
}
