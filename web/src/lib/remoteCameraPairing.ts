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
const DISCONNECT_GRACE_MS = 5_000;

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
  if (!cameraIndex) throw new Error(`Up to ${MAX_REMOTE_PHONE_CAMERAS} phone cameras can be paired at once.`);
  const cameraId = `remote-phone-${cameraIndex}`;
  let pairCode = generatePairCode();
  while (Array.from(sessions.values()).some((existing) => existing.pairCode === pairCode)) pairCode = generatePairCode();

  let signalClient: PairSignalClient | null = null;
  let peer: RTCPeerConnection | null = null;
  let closed = false;
  const hostSessionId = generatePairSessionId();
  let senderSessionId = '';
  const previousSenderSessions = new Set<string>();
  let pendingIce: RTCIceCandidateInit[] = [];
  let disconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let previewState: RemoteCameraPreviewState | null = null;
  let sendPreviewState: ((state: RemoteCameraPreviewState) => void) | null = null;
  let messageQueue = Promise.resolve();

  const clearDisconnectTimer = () => {
    if (disconnectTimer !== null) clearTimeout(disconnectTimer);
    disconnectTimer = null;
  };
  const session: RemotePhoneCameraSession = {
    cameraId, pairCode, status: 'waiting', stream: null, deviceStatus: null,
    setPreviewState: (state) => {
      previewState = state;
      sendPreviewState?.(state);
    },
    stop: async () => {
      if (closed) return;
      closed = true;
      clearDisconnectTimer();
      const currentPeer = peer;
      peer = null;
      currentPeer?.close();
      const client = signalClient;
      signalClient = null;
      if (client) {
        try {
          await client.send({ type: 'stop', from: 'host', ts: Date.now(), sessionId: hostSessionId });
        } catch (error) {
          console.warn('Unable to notify the phone that pairing stopped.', error);
        } finally {
          client.close();
        }
      }
      sessions.delete(cameraId);
      notifySessionsChanged();
    }
  };
  sessions.set(cameraId, session);
  notifySessionsChanged();

  const updateSession = (updates: Partial<RemotePhoneCameraSession>) => {
    if (closed) return;
    Object.assign(session, updates);
    notifySessionsChanged();
  };

  const createPeer = async () => {
    clearDisconnectTimer();
    const oldPeer = peer;
    peer = null;
    oldPeer?.close();
    pendingIce = [];
    sendPreviewState = null;
    updateSession({ stream: null, deviceStatus: null, status: 'connecting', error: undefined });
    const iceConfiguration = await getTemporaryIceConfiguration();
    if (closed) return;
    const current = new RTCPeerConnection({ iceServers: iceConfiguration.iceServers });
    peer = current;
    current.addTransceiver('video', { direction: 'recvonly' });
    const previewChannel = current.createDataChannel(REMOTE_PREVIEW_CHANNEL);
    const sendState = createPreviewStateSender(previewChannel);
    previewChannel.onopen = () => {
      if (peer !== current || closed) return;
      sendPreviewState = sendState;
      if (previewState) sendState(previewState);
    };
    previewChannel.onclose = () => {
      if (peer === current) sendPreviewState = null;
    };
    previewChannel.onerror = (error) => console.error('Remote camera preview channel failed.', error);
    const statusChannel = current.createDataChannel(REMOTE_CAMERA_STATUS_CHANNEL);
    statusChannel.onmessage = (event) => {
      if (peer !== current || closed) return;
      const deviceStatus = parseRemoteCameraStatus(event.data);
      if (!deviceStatus) {
        console.warn('Invalid phone camera status message.');
        return;
      }
      if (session.deviceStatus?.batteryPercent !== deviceStatus.batteryPercent ||
        session.deviceStatus?.wifiSignalLevel !== deviceStatus.wifiSignalLevel) updateSession({ deviceStatus });
    };
    statusChannel.onclose = () => {
      if (peer === current && session.deviceStatus) updateSession({ deviceStatus: null });
    };
    statusChannel.onerror = (error) => console.error('Remote camera status channel failed.', error);
    current.onicecandidate = (event) => {
      if (!event.candidate || !signalClient || closed || peer !== current) return;
      void signalClient.send({
        type: 'ice', from: 'host', payload: event.candidate.toJSON(), ts: Date.now(), sessionId: hostSessionId
      }).catch((error: unknown) => {
        if (peer === current) updateSession({ status: 'error', error: error instanceof Error ? error.message : 'Unable to send phone camera ICE candidate.' });
      });
    };
    current.ontrack = (event) => {
      if (closed || peer !== current || event.track.kind !== 'video') return;
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      updateSession({
        stream,
        status: current.connectionState === 'connected' && !event.track.muted ? 'connected' : 'connecting'
      });
      event.track.onunmute = () => {
        if (peer === current) updateSession({ stream, status: 'connected', error: undefined });
      };
      event.track.onended = () => {
        if (peer === current) updateSession({ stream: null, deviceStatus: null, status: 'connecting', error: 'Phone camera video ended. Waiting for reconnection.' });
      };
    };
    current.onconnectionstatechange = () => {
      if (peer !== current || closed) return;
      if (current.connectionState === 'connected') {
        clearDisconnectTimer();
        const hasLiveVideo = Boolean(session.stream?.getVideoTracks().some((track) => track.readyState === 'live' && !track.muted));
        updateSession({ status: hasLiveVideo ? 'connected' : 'connecting', error: undefined });
      } else if (current.connectionState === 'failed') {
        clearDisconnectTimer();
        updateSession({ status: 'connecting', stream: null, deviceStatus: null, error: 'Camera connection failed. Waiting for reconnection.' });
      } else if (current.connectionState === 'disconnected' && disconnectTimer === null) {
        disconnectTimer = setTimeout(() => {
          disconnectTimer = null;
          if (peer === current && current.connectionState === 'disconnected') {
            updateSession({ status: 'connecting', stream: null, deviceStatus: null, error: 'Camera connection interrupted. Waiting for reconnection.' });
          }
        }, DISCONNECT_GRACE_MS);
      }
    };
  };

  const sendOffer = async () => {
    const current = peer;
    const client = signalClient;
    if (!current || !client || closed || current.remoteDescription) return;
    if (!current.localDescription) {
      const offer = await current.createOffer();
      if (peer !== current || closed) return;
      await current.setLocalDescription(offer);
    }
    if (peer !== current || closed || current.localDescription?.type !== 'offer') return;
    await client.send({
      type: 'offer', from: 'host', payload: current.localDescription.toJSON(), ts: Date.now(), sessionId: hostSessionId
    });
  };

  try {
    await createPeer();
    if (closed) return session;
    const earlyMessages: PairSignalMessage[] = [];
    const handleMessage = (message: PairSignalMessage) => {
      if (closed || message.from !== 'sender') return;
      if (!signalClient) {
        earlyMessages.push(message);
        return;
      }
      messageQueue = messageQueue.then(async () => {
        if (closed) return;
        if (message.type === 'ready') {
          if (message.sessionId && previousSenderSessions.has(message.sessionId)) return;
          if (message.sessionId && senderSessionId && message.sessionId !== senderSessionId) {
            previousSenderSessions.add(senderSessionId);
            await createPeer();
          }
          senderSessionId = message.sessionId ?? senderSessionId;
          if (session.status !== 'connected') updateSession({ status: 'connecting', error: undefined });
          await sendOffer();
        } else if (message.sessionId && senderSessionId && message.sessionId !== senderSessionId) {
          return;
        } else if (message.type === 'answer' && message.payload && peer && !peer.remoteDescription) {
          const current = peer;
          await current.setRemoteDescription(new RTCSessionDescription(message.payload as RTCSessionDescriptionInit));
          for (const candidate of pendingIce) await current.addIceCandidate(new RTCIceCandidate(candidate));
          pendingIce = [];
        } else if (message.type === 'ice' && message.payload && peer) {
          const candidate = message.payload as RTCIceCandidateInit;
          if (peer.remoteDescription) await peer.addIceCandidate(new RTCIceCandidate(candidate));
          else pendingIce.push(candidate);
        } else if (message.type === 'stop') {
          await session.stop();
        }
      }).catch((error: unknown) => {
        updateSession({ status: 'error', error: error instanceof Error ? error.message : 'Phone camera signaling failed.' });
      });
    };
    const client = await createPairSignalClient(pairCode, handleMessage);
    if (closed) client.close();
    else {
      signalClient = client;
      earlyMessages.forEach(handleMessage);
    }
  } catch (error) {
    await session.stop();
    throw error;
  }
  return session;
}

export async function stopRemotePhoneCameraSession(cameraId: string): Promise<void> {
  const session = sessions.get(cameraId);
  if (session) await session.stop();
}
