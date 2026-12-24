export type LiveAudioSelection =
  | { kind: 'camera' }
  | { kind: 'microphone'; track: MediaStreamTrack }
  | { kind: 'none' };

export function composeLiveMedia(camera: MediaStream, selection: LiveAudioSelection): MediaStream {
  if (selection.kind === 'camera') return camera;
  const tracks: MediaStreamTrack[] = [...camera.getVideoTracks()];
  if (selection.kind === 'microphone') tracks.push(selection.track);
  return new MediaStream(tracks);
}

export function composeReplayMedia(camera: MediaStream, selection: LiveAudioSelection): MediaStream {
  const live = composeLiveMedia(camera, selection);
  return new MediaStream([
    ...live.getVideoTracks(),
    ...live.getAudioTracks().filter((track) => track.enabled && track.readyState === 'live')
  ]);
}
