import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPreviewStateReceiver, REMOTE_PREVIEW_CHANNEL, type RemoteCameraPreviewState } from './remoteCameraPreview';
import { createRemotePhoneCameraSession } from './remoteCameraPairing';

vi.mock('@/lib/webrtcPairing', () => ({
  createPairSignalClient: async () => ({ send: async () => {}, close: () => {}, transport: 'supabase' }),
  generatePairCode: () => 'ABC123',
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
  messages: string[] = [];
  send(message: string) { this.messages.push(message); }
}

describe('paired phone preview state', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('sends the latest cached state when the channel opens and subsequent changes', async () => {
    const channel = new PreviewChannel();
    const createDataChannel = vi.fn(() => channel);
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
    await session.stop();
  });
});
