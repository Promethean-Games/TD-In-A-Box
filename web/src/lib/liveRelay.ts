import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { getTemporaryIceConfiguration } from '@/lib/turnIce';

type RelayMessageType =
  | 'viewer-ready'
  | 'viewer-answer'
  | 'viewer-ice'
  | 'viewer-stop'
  | 'host-offer'
  | 'host-ice'
  | 'host-camera-transition'
  | 'host-stop';

interface RelayMessage {
  type: RelayMessageType;
  viewerId?: string;
  payload?: unknown;
  ts: number;
}

export interface HostChannelRelay {
  channelId: string;
  updateStream: (stream: MediaStream) => Promise<void>;
  stop: () => Promise<void>;
}

export interface ViewerChannelRelay {
  channelId: string;
  stop: () => Promise<void>;
}

function createRelayChannelKey(channelId: string): string {
  return `tdiab-live-relay-${channelId}`;
}

function randomRelayId(): string {
  return `viewer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function relayErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return fallback;
}

async function subscribeRelayChannel(channelName: string) {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase signaling is required for cross-device TDTV live relay.');
  }
  const channel = supabase.channel(channelName, {
    config: { broadcast: { self: true } }
  });
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      void channel.unsubscribe();
      reject(error);
    };
    const timeout = window.setTimeout(() => {
      fail(new Error('Timed out waiting for TDTV relay signaling channel.'));
    }, 7000);
    channel.subscribe((status, error) => {
      if (settled) return;
      if (status === 'SUBSCRIBED') {
        settled = true;
        window.clearTimeout(timeout);
        resolve();
        return;
      }
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || error) {
        fail(error ?? new Error('Unable to subscribe to TDTV relay signaling channel.'));
      }
    });
  });
  return channel;
}

async function sendRelayMessage(
  relayChannel: Awaited<ReturnType<typeof subscribeRelayChannel>>,
  message: RelayMessage
): Promise<void> {
  await relayChannel.send({
    type: 'broadcast',
    event: 'relay',
    payload: message
  });
}

export async function createHostChannelRelay(
  channelId: string,
  initialStream: MediaStream,
  onError?: (message: string) => void
): Promise<HostChannelRelay> {
  const relayChannel = await subscribeRelayChannel(createRelayChannelKey(channelId));
  const peersByViewerId = new Map<string, RTCPeerConnection>();
  const pendingPeerSetupByViewerId = new Map<string, Promise<void>>();
  const pendingIceByViewerId = new Map<string, RTCIceCandidateInit[]>();
  let currentStream = initialStream;
  let isClosed = false;

  const closeViewerPeer = (viewerId: string) => {
    const peer = peersByViewerId.get(viewerId);
    if (peer) {
      peer.close();
      peersByViewerId.delete(viewerId);
    }
    pendingIceByViewerId.delete(viewerId);
  };

  const addTracksToPeer = (peer: RTCPeerConnection, stream: MediaStream) => {
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      peer.addTrack(videoTrack, stream);
    }
    const audioTrack = stream.getAudioTracks()[0];
    if (audioTrack) {
      peer.addTrack(audioTrack, stream);
    }
  };

  const sendPeerOffer = async (viewerId: string, peer: RTCPeerConnection) => {
    if (!peer.localDescription || peer.localDescription.type !== 'offer') return;
    await sendRelayMessage(relayChannel, {
      type: 'host-offer',
      viewerId,
      payload: peer.localDescription.toJSON(),
      ts: Date.now()
    });
  };

  const flushPendingIce = async (viewerId: string, peer: RTCPeerConnection) => {
    const candidates = pendingIceByViewerId.get(viewerId) ?? [];
    pendingIceByViewerId.delete(viewerId);
    for (const candidate of candidates) {
      try {
        await peer.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (error) {
        onError?.(relayErrorMessage(error, 'Failed to apply queued viewer ICE candidate.'));
      }
    }
  };

  const createPeerForViewer = async (viewerId: string) => {
    const existingPeer = peersByViewerId.get(viewerId);
    if (existingPeer && !['failed', 'disconnected', 'closed'].includes(existingPeer.connectionState)) {
      if (existingPeer.signalingState === 'have-local-offer' && !existingPeer.remoteDescription) {
        await sendPeerOffer(viewerId, existingPeer);
      }
      return;
    }

    const pendingSetup = pendingPeerSetupByViewerId.get(viewerId);
    if (pendingSetup) return;

    const setup = (async () => {
      closeViewerPeer(viewerId);
      const iceConfiguration = await getTemporaryIceConfiguration({
        onDiagnostic: (message) => onError?.(message)
      });
      if (isClosed) return;
      const peer = new RTCPeerConnection({ iceServers: iceConfiguration.iceServers });
      peersByViewerId.set(viewerId, peer);
      addTracksToPeer(peer, currentStream);

      peer.onicecandidate = (event) => {
        if (!event.candidate || isClosed) return;
        void sendRelayMessage(relayChannel, {
          type: 'host-ice',
          viewerId,
          payload: event.candidate.toJSON(),
          ts: Date.now()
        }).catch((error) => {
          onError?.(relayErrorMessage(error, 'Failed to send host ICE candidate.'));
        });
      };

      peer.onconnectionstatechange = () => {
        if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected' || peer.connectionState === 'closed') {
          closeViewerPeer(viewerId);
        }
      };

      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      await sendPeerOffer(viewerId, peer);
    })();

    pendingPeerSetupByViewerId.set(viewerId, setup);
    try {
      await setup;
    } finally {
      if (pendingPeerSetupByViewerId.get(viewerId) === setup) {
        pendingPeerSetupByViewerId.delete(viewerId);
      }
    }
  };

  relayChannel.on('broadcast', { event: 'relay' }, ({ payload }) => {
    const message = payload as RelayMessage;
    if (!message || typeof message.type !== 'string') return;

    if (message.type === 'viewer-ready' && message.viewerId) {
      void createPeerForViewer(message.viewerId).catch((error) => {
        onError?.(relayErrorMessage(error, 'Failed to initialize viewer relay.'));
      });
      return;
    }

    if (message.type === 'viewer-answer' && message.viewerId && message.payload) {
      const peer = peersByViewerId.get(message.viewerId);
      if (!peer) return;
      void (async () => {
        try {
          await peer.setRemoteDescription(new RTCSessionDescription(message.payload as RTCSessionDescriptionInit));
          await flushPendingIce(message.viewerId as string, peer);
        } catch (error) {
          onError?.(relayErrorMessage(error, 'Failed to apply viewer answer.'));
        }
      })();
      return;
    }

    if (message.type === 'viewer-ice' && message.viewerId && message.payload) {
      const peer = peersByViewerId.get(message.viewerId);
      if (!peer) return;
      const candidate = message.payload as RTCIceCandidateInit;
      if (!peer.remoteDescription) {
        const pending = pendingIceByViewerId.get(message.viewerId) ?? [];
        pending.push(candidate);
        pendingIceByViewerId.set(message.viewerId, pending);
        return;
      }
      void peer.addIceCandidate(new RTCIceCandidate(candidate)).catch((error) => {
        onError?.(relayErrorMessage(error, 'Failed to apply viewer ICE candidate.'));
      });
      return;
    }

    if (message.type === 'viewer-stop' && message.viewerId) {
      closeViewerPeer(message.viewerId);
    }
  });

  return {
    channelId,
    updateStream: async (stream: MediaStream) => {
      currentStream = stream;
      try {
        await sendRelayMessage(relayChannel, {
          type: 'host-camera-transition',
          ts: Date.now()
        });
      } catch (error) {
        onError?.(relayErrorMessage(error, 'Failed to notify viewers about the camera transition.'));
      }

      await new Promise<void>((resolve) => window.setTimeout(resolve, 220));
      if (isClosed || currentStream !== stream) return;
      const nextVideoTrack = stream.getVideoTracks()[0] ?? null;
      const nextAudioTrack = stream.getAudioTracks()[0] ?? null;
      peersByViewerId.forEach((peer) => {
        peer.getSenders().forEach((sender) => {
          if (sender.track?.kind === 'video') {
            void sender.replaceTrack(nextVideoTrack).catch((error) => {
              onError?.(relayErrorMessage(error, 'Failed to switch the live video track.'));
            });
          } else if (sender.track?.kind === 'audio') {
            void sender.replaceTrack(nextAudioTrack).catch((error) => {
              onError?.(relayErrorMessage(error, 'Failed to switch the live audio track.'));
            });
          }
        });
      });
    },
    stop: async () => {
      if (isClosed) return;
      isClosed = true;
      await sendRelayMessage(relayChannel, {
        type: 'host-stop',
        ts: Date.now()
      }).catch(() => undefined);
      peersByViewerId.forEach((peer) => peer.close());
      peersByViewerId.clear();
      await relayChannel.unsubscribe();
    }
  };
}

export async function createViewerChannelRelay(
  channelId: string,
  onStream: (stream: MediaStream | null) => void,
  onError?: (message: string) => void,
  onCameraTransition?: () => void,
  onDiagnostic?: (message: string) => void
): Promise<ViewerChannelRelay> {
  const relayChannel = await subscribeRelayChannel(createRelayChannelKey(channelId));
  const viewerId = randomRelayId();
  let iceConfiguration: Awaited<ReturnType<typeof getTemporaryIceConfiguration>>;
  try {
    iceConfiguration = await getTemporaryIceConfiguration({
      onDiagnostic
    });
  } catch (error) {
    await relayChannel.unsubscribe();
    throw error;
  }
  const peer = new RTCPeerConnection({ iceServers: iceConfiguration.iceServers });
  let isClosed = false;
  let hasReceivedOffer = false;
  let readyRetryTimer: number | null = null;
  let remoteDescriptionTask: Promise<void> | null = null;
  const pendingIceCandidates: RTCIceCandidateInit[] = [];

  const sendViewerReady = () => sendRelayMessage(relayChannel, {
    type: 'viewer-ready',
    viewerId,
    ts: Date.now()
  });

  const startReadyRetry = () => {
    if (readyRetryTimer !== null) return;
    readyRetryTimer = window.setInterval(() => {
      if (hasReceivedOffer || isClosed) return;
      void sendViewerReady().catch((error) => {
        onError?.(relayErrorMessage(error, 'Failed to request TDTV live stream.'));
      });
    }, 2500);
  };

  peer.onconnectionstatechange = () => {
    if (peer.connectionState !== 'failed' && peer.connectionState !== 'disconnected') return;
    if (peer.connectionState === 'failed') {
      onError?.('The live video connection failed. Check the network and TURN relay configuration.');
    }
    onStream(null);
    hasReceivedOffer = false;
    remoteDescriptionTask = null;
    startReadyRetry();
  };

  const flushPendingIce = async () => {
    for (const candidate of pendingIceCandidates.splice(0)) {
      try {
        await peer.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (error) {
        onError?.(relayErrorMessage(error, 'Failed to apply queued host ICE candidate.'));
      }
    }
  };

  peer.ontrack = (event) => {
    const stream = event.streams?.[0] ?? null;
    if (stream) {
      onStream(stream);
      return;
    }
    if (event.track) {
      const fallback = new MediaStream([event.track]);
      onStream(fallback);
    }
  };

  peer.onicecandidate = (event) => {
    if (!event.candidate || isClosed) return;
    void sendRelayMessage(relayChannel, {
      type: 'viewer-ice',
      viewerId,
      payload: event.candidate.toJSON(),
      ts: Date.now()
    }).catch((error) => onError?.(relayErrorMessage(error, 'Failed to send viewer ICE candidate.')));
  };

  relayChannel.on('broadcast', { event: 'relay' }, ({ payload }) => {
    const message = payload as RelayMessage;
    if (!message || typeof message.type !== 'string') return;

    if (message.type === 'host-stop') {
      if (!isClosed) {
        onStream(null);
        hasReceivedOffer = false;
        remoteDescriptionTask = null;
        pendingIceCandidates.length = 0;
        startReadyRetry();
      }
      return;
    }

    if (message.type === 'host-camera-transition') {
      onCameraTransition?.();
      return;
    }

    if (!message.viewerId || message.viewerId !== viewerId) return;

    if (message.type === 'host-offer' && message.payload) {
      if (hasReceivedOffer || remoteDescriptionTask) return;
      hasReceivedOffer = true;
      if (readyRetryTimer !== null) {
        window.clearInterval(readyRetryTimer);
        readyRetryTimer = null;
      }
      void (async () => {
        remoteDescriptionTask = (async () => {
          const offer = message.payload as RTCSessionDescriptionInit;
          await peer.setRemoteDescription(new RTCSessionDescription(offer));
          await flushPendingIce();
          const answer = await peer.createAnswer();
          await peer.setLocalDescription(answer);
          await sendRelayMessage(relayChannel, {
            type: 'viewer-answer',
            viewerId,
            payload: answer,
            ts: Date.now()
          });
        })();
        try {
          await remoteDescriptionTask;
        } catch (error) {
          onError?.(relayErrorMessage(error, 'Failed to answer host relay offer.'));
          hasReceivedOffer = false;
          remoteDescriptionTask = null;
            startReadyRetry();
          }
      })();
      return;
    }

    if (message.type === 'host-ice' && message.payload) {
      const candidate = message.payload as RTCIceCandidateInit;
      if (!peer.remoteDescription) {
        pendingIceCandidates.push(candidate);
        return;
      }
      void peer.addIceCandidate(new RTCIceCandidate(candidate)).catch((error) => {
        onError?.(relayErrorMessage(error, 'Failed to apply host ICE candidate.'));
      });
    }
  });

  try {
    await sendViewerReady();
  } catch (error) {
    peer.close();
    await relayChannel.unsubscribe();
    throw error;
  }
  startReadyRetry();

  return {
    channelId,
    stop: async () => {
      if (isClosed) return;
      isClosed = true;
      if (readyRetryTimer !== null) {
        window.clearInterval(readyRetryTimer);
        readyRetryTimer = null;
      }
      await sendRelayMessage(relayChannel, {
        type: 'viewer-stop',
        viewerId,
        ts: Date.now()
      }).catch(() => undefined);
      peer.close();
      await relayChannel.unsubscribe();
    }
  };
}
