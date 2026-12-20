import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPreviewStateReceiver, REMOTE_PREVIEW_CHANNEL, type RemoteCameraPreviewState } from './remoteCameraPreview';
import { createRemotePhoneCameraSession } from './remoteCameraPairing';
import { REMOTE_CAMERA_STATUS_CHANNEL } from './remoteCameraStatus';

const codes = vi.hoisted(() => ({ next: 0 }));
vi.mock('@/lib/webrtcPairing', () => ({
  createPairSignalClient: async () => ({ send: async () => {}, close: () => {}, transport: 'supabase' }),
  generatePairCode: () => `CODE${++codes.next}`,
  generatePairSessionId: () => 'host-session'
}));
vi.mock('@/lib/turnIce', () => ({ getTemporaryIceConfiguration: async () => ({ iceServers: [] }) }));

class PreviewChannel extends EventTarget {
  readyState = 'connecting';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  messages: string[] = [];
  send(message: string) { this.messages.push(message); }
}

describe('paired phone preview state', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('sends the latest cached state when the channel opens and subsequent changes', async () => {
    const channel = new PreviewChannel();
    const statusChannel = new PreviewChannel();
    const createDataChannel = vi.fn((label: string) => label === REMOTE_CAMERA_STATUS_CHANNEL ? statusChannel : channel);
    vi.stubGlobal('RTCPeerConnection', class {
      addTransceiver() {}
      createDataChannel = createDataChannel;
      close() {}
    });

    const session = await createRemotePhoneCameraSession();
    const state: RemoteCameraPreviewState = { aspectRatio: 16 / 7, stageWidth: 800, viewportWidth: 1200, frame: null, isSelected: true, available: true };
    const updated = { ...state, isSelected: false, aspectRatio: 16 / 10 };
    session.setPreviewState(state);
    expect(channel.messages).toEqual([]);
    expect(createDataChannel).toHaveBeenCalledWith(REMOTE_PREVIEW_CHANNEL);

    channel.readyState = 'open';
    channel.onopen?.();
    session.setPreviewState(updated);
    const receive = vi.fn();
    const receiver = createPreviewStateReceiver(receive);
    channel.messages.forEach(receiver);
    expect(receive.mock.calls).toEqual([[state], [updated]]);
    statusChannel.onmessage?.({ data: JSON.stringify({ batteryPercent: 42, wifiSignalLevel: 3 }) });
    expect(session.deviceStatus).toEqual({ batteryPercent: 42, wifiSignalLevel: 3 });
    statusChannel.onmessage?.({ data: JSON.stringify({ batteryPercent: 200, wifiSignalLevel: 3 }) });
    expect(session.deviceStatus?.batteryPercent).toBe(42);
    statusChannel.onclose?.();
    expect(session.deviceStatus).toBeNull();
    await session.stop();
  });

  it('keeps status and disconnects independent for each camera', async () => {
    const statusChannels: PreviewChannel[] = [];
    vi.stubGlobal('RTCPeerConnection', class {
      addTransceiver() {}
      createDataChannel(label: string) {
        const channel = new PreviewChannel();
        if (label === REMOTE_CAMERA_STATUS_CHANNEL) statusChannels.push(channel);
        return channel;
      }
      close() {}
    });

    const first = await createRemotePhoneCameraSession();
    const second = await createRemotePhoneCameraSession();
    statusChannels[0].onmessage?.({ data: '{"batteryPercent":12,"wifiSignalLevel":1}' });
    statusChannels[1].onmessage?.({ data: '{"batteryPercent":87,"wifiSignalLevel":4}' });
    expect(first.deviceStatus).toEqual({ batteryPercent: 12, wifiSignalLevel: 1 });
    expect(second.deviceStatus).toEqual({ batteryPercent: 87, wifiSignalLevel: 4 });
    statusChannels[0].onclose?.();
    expect(first.deviceStatus).toBeNull();
    expect(second.deviceStatus?.batteryPercent).toBe(87);
    await first.stop();
    await second.stop();
  });
});
