import { describe, expect, it } from 'vitest';
import { countConnectedCameras } from './tournamentCameraPresence';
import type { RemotePhoneCameraSession } from './remoteCameraPairing';

function stream(state: MediaStreamTrackState): MediaStream {
  return { getVideoTracks: () => [{ readyState: state }] } as MediaStream;
}

function phone(cameraId: string, status: RemotePhoneCameraSession['status'], video: MediaStream | null): RemotePhoneCameraSession {
  return { cameraId, status, stream: video, deviceStatus: null, pairCode: '', setPreviewState: () => {}, stop: async () => {} };
}

describe('connected camera counts', () => {
  it('counts live phones once, including a selected preview, and excludes dead or waiting feeds', () => {
    const active = stream('live');
    expect(countConnectedCameras({
      connectedIds: ['remote-phone-1', 'remote-phone-2', 'old-device'],
      selectedId: 'remote-phone-1',
      activeStream: active,
      networkPlaying: false
    }, [
      phone('remote-phone-1', 'connected', active),
      phone('remote-phone-2', 'connected', stream('ended')),
      phone('remote-phone-3', 'waiting', active)
    ])).toBe(1);
  });

  it('counts independently connected phones and a live selected USB or network camera', () => {
    const livePhone = phone('remote-phone-1', 'connected', stream('live'));
    expect(countConnectedCameras({
      connectedIds: ['usb'],
      selectedId: 'usb',
      activeStream: stream('live'),
      networkPlaying: false
    }, [livePhone])).toBe(2);
    expect(countConnectedCameras({
      connectedIds: ['network'],
      selectedId: 'network',
      activeStream: null,
      networkPlaying: true
    }, [livePhone])).toBe(2);
  });

  it('does not count stored configuration or a preview that is not connected', () => {
    expect(countConnectedCameras({
      connectedIds: ['old'],
      selectedId: 'other',
      activeStream: stream('live'),
      networkPlaying: false
    }, [])).toBe(0);
    expect(countConnectedCameras({
      connectedIds: ['old'],
      selectedId: 'old',
      activeStream: stream('ended'),
      networkPlaying: false
    }, [])).toBe(0);
  });
});
