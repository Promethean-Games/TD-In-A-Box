import {
  createPairSignalClient,
  generatePairCode,
  generatePairSessionId,
  type PairSignalClient,
  type PairSignalMessage
} from '@/lib/webrtcPairing';
import { getTemporaryIceConfiguration } from '@/lib/turnIce';
import { createPreviewStateSender, REMOTE_PREVIEW_CHANNEL, type RemoteCameraPreviewState } from '@/lib/remoteCameraPreview';
import { parseRemoteCameraStatus, REMOTE_CAMERA_STATUS_CHANNEL, type RemoteCameraStatus } from '@/lib/remoteCameraStatus';

export const MAX_REMOTE_PHONE_CAMERAS = 3;

export interface RemotePhoneCameraSession {
  cameraId: string;
  pairCode: string;
  status: 'waiting' | 'connecting' | 'connected' | 'error';
  stream: MediaStream | null;
  deviceStatus: RemoteCameraStatus | null;
  error?: string;
  setPreviewState: (state: RemoteCameraPreviewState) => void;
  stop: () => Promise<void>;
}

const sessions = new Map<string, RemotePhoneCameraSession>();
const listeners = new Set<() => void>();

export function getNextRemotePhoneCameraIndex(cameraIds: Iterable<string>): number | null {
  const usedIds = new Set(cameraIds);
  return Array.from({ length: MAX_REMOTE_PHONE_CAMERAS }, (_, index) => index + 1)
    .find((index) => !usedIds.has(`remote-phone-${index}`)) ?? null;
}

function notifySessionsChanged(): void {
  listeners.forEach((listener) => listener());
}

export function getRemotePhoneCameraSessions(): RemotePhoneCameraSession[] {
  return Array.from(sessions.values());
}

export function subscribeToRemotePhoneCameraSessions(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function createRemotePhoneCameraSession(): Promise<RemotePhoneCameraSession> {
  if (sessions.size >= MAX_REMOTE_PHONE_CAMERAS) {
    throw new Error(`Up to ${MAX_REMOTE_PHONE_CAMERAS} phone cameras can be paired at once.`);
  }

  const cameraIndex = getNextRemotePhoneCameraIndex(sessions.keys());
  if (!cameraIndex) {
    throw new Error(`Up to ${MAX_REMOTE_PHONE_CAMERAS} phone cameras can be paired at once.`);
  }

  const cameraId = `remote-phone-${cameraIndex}`;
  let signalClient: PairSignalClient | null = null;
  let peer: RTCPeerConnection | null = null;
  let closed = false;
  const hostSessionId = generatePairSessionId();
  let senderSessionId = '';
  let pendingIce: RTCIceCandidateInit[] = [];
  let isCreatingOffer = false;
  let previewState: RemoteCameraPreviewState | null = null;
  let sendPreviewState: ((state: RemoteCameraPreviewState) => void) | null = null;

  let pairCode = generatePairCode();
  while (Array.from(sessions.values()).some((existing) => existing.pairCode === pairCode)) {
    pairCode = generatePairCode();
  }

  const session: RemotePhoneCameraSession = {
    cameraId,
    pairCode,
    status: 'waiting',
    stream: null,
    deviceStatus: null,
    setPreviewState: (state) => {
      previewState = state;
      if (sendPreviewState) sendPreviewState(state);
    },
    stop: async () => {
      if (closed) return;
      closed = true;
      if (signalClient) {
        await signalClient.send({
          type: 'stop',
          from: 'host',
          ts: Date.now(),
          sessionId: hostSessionId
        }).catch(() => undefined);
        signalClient.close();
        signalClient = null;
      }
      peer?.close();
      peer = null;
      sessions.delete(cameraId);
      notifySessionsChanged();
    }
  };

  sessions.set(cameraId, session);
  notifySessionsChanged();

  const updateSession = (updates: Partial<RemotePhoneCameraSession>) => {
    Object.assign(session, updates);
    notifySessionsChanged();
  };

  const sendOffer = async () => {
    if (!peer || !signalClient || closed || peer.remoteDescription) return;
    if (peer.localDescription?.type === 'offer') {
      await signalClient.send({
        type: 'offer',
        from: 'host',
        payload: peer.localDescription.toJSON(),
        ts: Date.now(),
        sessionId: hostSessionId
      });
      return;
    }
    if (isCreatingOffer || peer.signalingState !== 'stable') return;
    isCreatingOffer = true;
    try {
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      const localDescription = peer.localDescription;
      if (closed || !signalClient || localDescription?.type !== 'offer') return;
      await signalClient.send({
        type: 'offer',
        from: 'host',
        payload: localDescription.toJSON(),
        ts: Date.now(),
        sessionId: hostSessionId
      });
    } finally {
      isCreatingOffer = false;
    }
  };

  try {
    signalClient = await createPairSignalClient(session.pairCode, (message: PairSignalMessage) => {
      if (closed || message.from !== 'sender') return;

      void (async () => {
        if (message.type === 'ready') {
          senderSessionId = message.sessionId ?? senderSessionId;
          updateSession({ status: 'connecting', error: undefined });
          await sendOffer();
          return;
        }

        if (message.sessionId && senderSessionId && message.sessionId !== senderSessionId) return;

        if (message.type === 'answer' && message.payload && peer && !peer.remoteDescription) {
          await peer.setRemoteDescription(new RTCSessionDescription(message.payload as RTCSessionDescriptionInit));
          for (const candidate of pendingIce) {
            await peer.addIceCandidate(new RTCIceCandidate(candidate));
          }
          pendingIce = [];
          return;
        }

        if (message.type === 'ice' && message.payload && peer) {
          const candidate = message.payload as RTCIceCandidateInit;
          if (peer.remoteDescription) {
            await peer.addIceCandidate(new RTCIceCandidate(candidate));
          } else {
            pendingIce.push(candidate);
          }
          return;
        }

        if (message.type === 'stop') {
          await session.stop();
        }
      })().catch((error: unknown) => {
        if (closed) return;
        updateSession({
          status: 'error',
          error: error instanceof Error ? error.message : 'Phone camera signaling failed.'
        });
      });
    });
    if (closed) {
      signalClient.close();
      signalClient = null;
      return session;
    }

    const iceConfiguration = await getTemporaryIceConfiguration();
    if (closed) return session;
    peer = new RTCPeerConnection({ iceServers: iceConfiguration.iceServers });
    peer.addTransceiver('video', { direction: 'recvonly' });
    const previewChannel = peer.createDataChannel(REMOTE_PREVIEW_CHANNEL);
    const sendState = createPreviewStateSender(previewChannel);
    previewChannel.onopen = () => {
      sendPreviewState = sendState;
      if (previewState) sendState(previewState);
    };
    previewChannel.onclose = () => {
      sendPreviewState = null;
    };
    previewChannel.onerror = (error) => console.error('Remote camera preview channel failed.', error);
    const statusChannel = peer.createDataChannel(REMOTE_CAMERA_STATUS_CHANNEL);
    statusChannel.onmessage = (event) => {
      const deviceStatus = parseRemoteCameraStatus(event.data);
      if (!deviceStatus) {
        console.warn('Invalid phone camera status message.');
        return;
      }
      if (!closed && (session.deviceStatus?.batteryPercent !== deviceStatus.batteryPercent ||
        session.deviceStatus?.wifiSignalLevel !== deviceStatus.wifiSignalLevel)) {
        updateSession({ deviceStatus });
      }
    };
    statusChannel.onclose = () => {
      if (!closed && session.deviceStatus) updateSession({ deviceStatus: null });
    };
    statusChannel.onerror = (error) => console.error('Remote camera status channel failed.', error);

    peer.onicecandidate = (event) => {
      if (!event.candidate || !signalClient || closed) return;
      void signalClient.send({
        type: 'ice',
        from: 'host',
        payload: event.candidate.toJSON(),
        ts: Date.now(),
        sessionId: hostSessionId
      }).catch((error: unknown) => {
        updateSession({
          status: 'error',
          error: error instanceof Error ? error.message : 'Unable to send phone camera ICE candidate.'
        });
      });
    };

    peer.ontrack = (event) => {
      if (closed || event.track.kind !== 'video') return;
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      updateSession({ stream, status: 'connecting' });
      event.track.onunmute = () => {
        if (!closed) updateSession({ stream, status: 'connected', error: undefined });
      };
      event.track.onended = () => {
        if (closed) return;
        updateSession({ stream: null, deviceStatus: null, status: 'error', error: 'Phone camera video ended. Reconnect the phone.' });
      };
    };

    peer.onconnectionstatechange = () => {
      if (!peer || closed) return;
      if (peer.connectionState === 'connected') {
        const hasLiveVideo = Boolean(
          session.stream?.getVideoTracks().some((track) => track.readyState === 'live' && !track.muted)
        );
        updateSession({
          status: hasLiveVideo ? 'connected' : 'connecting',
          error: undefined
        });
      } else if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected') {
        updateSession({
          status: 'error',
          deviceStatus: null,
          error: `Phone camera connection ${peer.connectionState}. Reconnect the phone.`
        });
      }
    };
  } catch (error) {
    updateSession({
      status: 'error',
      error: error instanceof Error ? error.message : 'Unable to start phone camera pairing.'
    });
    await session.stop();
    throw error;
  }

  return session;
}

export async function stopRemotePhoneCameraSession(cameraId: string): Promise<void> {
  const session = sessions.get(cameraId);
  if (session) await session.stop();
}
