export interface LocalBroadcastMediaOptions {
  cameraId?: string;
  microphoneId?: string;
  audio: boolean;
}

export function requestLocalBroadcastMedia({
  cameraId, microphoneId, audio
}: LocalBroadcastMediaOptions): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera and microphone access is unavailable in this browser.');
  }
  return navigator.mediaDevices.getUserMedia({
    video: {
      deviceId: cameraId ? { exact: cameraId } : undefined,
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30, max: 60 }
    },
    audio: audio ? (microphoneId ? { deviceId: { exact: microphoneId } } : true) : false
  });
}
