import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { getTemporaryIceConfiguration } from '@/lib/turnIce';
import { createRelayHealth, videoStats, type RelayHealthCallback } from '@/lib/relayHealth';
import { authorizeLiveBroadcast, clearLiveBroadcastAuthorization, markLiveBroadcastAuthorized } from '@/lib/broadcastModeration';
import { getTdtvBroadcastByChannelId, subscribeToTdtvBroadcastDirectory } from '@/lib/broadcastDirectory';
import type { ReplayMetadata } from '@/lib/instantReplay';
import type { BroadcastOverlayFrame } from '@/lib/broadcast';
import { isPlayerIntroduction, type PlayerIntroduction } from '@/lib/playerIntroduction';

type RelayMessageType =
  | 'viewer-ready'
  | 'viewer-answer'
  | 'viewer-ice'
  | 'viewer-stop'
  | 'host-offer'
  | 'host-ice'
  | 'host-camera-transition'
  | 'host-replay-transition'
  | 'host-presentation-state'
  | 'host-overlay-state'
  | 'host-stop';

export interface ReplayPresentationState {
  mode: 'LIVE' | 'REPLAY';
  speed: 1 | 0.5;
  metadata: ReplayMetadata | null;
  intro?: PlayerIntroduction | null;
  standaloneMatch?: boolean;
}

interface RelayMessage {
  type: RelayMessageType;
  viewerId?: string;
  payload?: unknown;
  ts: number;
}

export interface HostChannelRelay {
  channelId: string;
  broadcastId: string;
  relaySessionId: string;
  updateStream: (stream: MediaStream) => Promise<void>;
  updatePresentation: (presentation: ReplayPresentationState) => Promise<void>;
  updateOverlay: (overlay: BroadcastOverlayFrame | null) => Promise<void>;
  subscribeHealth: (listener: RelayHealthCallback) => () => void;
  stop: () => Promise<void>;
}

export interface ViewerChannelRelay {
  channelId: string;
  stop: () => Promise<void>;
}

function createRelayChannelKey(channelId: string, relaySessionId?: string): string {
  return `tdiab-live-relay-${channelId}${relaySessionId ? `-${relaySessionId}` : ''}`;
}

function randomRelayId(): string {
  return `viewer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function relayErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return fallback;
}

function iceRequestStatus(configuration: Awaited<ReturnType<typeof getTemporaryIceConfiguration>>): string {
  if (configuration.source !== 'cloudflare-turn') return 'Fallback ICE servers';
  const hasTurnCredentials = configuration.iceServers.some((server) => {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    return urls.some((url) => /^turns?:/i.test(url)) &&
      Boolean(server.username) && typeof server.credential === 'string' && Boolean(server.credential);
  });
  return hasTurnCredentials ? 'Credentials received (not verified)' : 'No TURN credentials in response';
}

function isReplayPresentationState(value: unknown): value is ReplayPresentationState {
  if (!value || typeof value !== 'object') return false;
  const presentation = value as Record<string, unknown>;
  if (presentation.standaloneMatch !== undefined && typeof presentation.standaloneMatch !== 'boolean') return false;
  if (presentation.intro !== undefined && presentation.intro !== null && !isPlayerIntroduction(presentation.intro)) return false;
  if (
    (presentation.mode !== 'LIVE' && presentation.mode !== 'REPLAY') ||
    (presentation.speed !== 1 && presentation.speed !== 0.5)
  ) return false;
  if (presentation.metadata === null) return true;
  if (!presentation.metadata || typeof presentation.metadata !== 'object') return false;
  const metadata = presentation.metadata as Record<string, unknown>;
  if (!Array.isArray(metadata.players) || metadata.players.length !== 2) return false;
  if (metadata.standalone !== undefined && metadata.standalone !== null) {
    if (typeof metadata.standalone !== 'object') return false;
    const score = metadata.standalone as Record<string, unknown>;
    if (!Number.isSafeInteger(score.revision) || (score.revision as number) < 0 ||
      !['8-Ball', '9-Ball', '10-Ball', 'One Pocket', 'Straight Pool', 'Banks', 'Other'].includes(String(score.gameType)) ||
      !['SCHEDULED', 'IN_PROGRESS', 'COMPLETED'].includes(String(score.status)) ||
      (score.breaker !== 0 && score.breaker !== 1) ||
      (score.winner !== null && score.winner !== 0 && score.winner !== 1) ||
      !Array.isArray(score.players) || score.players.length !== 2 ||
      !score.players.every((player: unknown) => {
        if (!player || typeof player !== 'object') return false;
        const entry = player as Record<string, unknown>;
        return typeof entry.name === 'string' && entry.name.length <= 100 &&
          Number.isInteger(entry.raceTo) && (entry.raceTo as number) >= 1 && (entry.raceTo as number) <= 11 &&
          Number.isSafeInteger(entry.score) && (entry.score as number) >= 0;
      })) return false;
  }
  return metadata.players.every((player) => (
    Boolean(player) &&
    typeof player === 'object' &&
    typeof (player as Record<string, unknown>).name === 'string' &&
    typeof (player as Record<string, unknown>).score === 'number'
  ));
}

function isMatchOverlay(value: unknown): value is BroadcastOverlayFrame {
  if (!value || typeof value !== 'object') return false;
  const frame = value as Record<string, unknown>;
  return frame.kind === 'RACE' && typeof frame.id === 'string' &&
    typeof frame.label === 'string' && typeof frame.title === 'string' &&
    typeof frame.subtitle === 'string' && typeof frame.durationSeconds === 'number' &&
    typeof frame.showScores === 'boolean' && Array.isArray(frame.players) &&
    (frame.matchLabel === undefined || (typeof frame.matchLabel === 'string' && frame.matchLabel.length <= 120)) &&
    (frame.raceTo === undefined || (typeof frame.raceTo === 'number' && Number.isInteger(frame.raceTo) && frame.raceTo >= 1 && frame.raceTo <= 11)) &&
    frame.players.length === 2 && frame.players.every((player: unknown) => {
      if (!player || typeof player !== 'object') return false;
      const item = player as Record<string, unknown>;
      return typeof item.id === 'string' && typeof item.name === 'string' &&
        typeof item.score === 'number' && Number.isFinite(item.score);
    });
}

async function subscribeRelayChannel(channelName: string, onSubscribed?: () => void, onStatus?: (status: string) => void) {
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
      onStatus?.(status);
      if (status === 'SUBSCRIBED') onSubscribed?.();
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
  const result = await relayChannel.send({
    type: 'broadcast',
    event: 'relay',
    payload: message
  });
  if (result !== 'ok') throw new Error('TDTV signaling message was not acknowledged.');
}

export async function createHostChannelRelay(
  channelId: string,
  broadcastId: string,
  relaySessionId: string,
  initialStream: MediaStream,
  onError?: (message: string) => void,
  onClosed?: () => void,
  onSubscribed?: () => void,
  onHealth?: RelayHealthCallback
): Promise<HostChannelRelay> {
  const health = createRelayHealth(onHealth);
  health.update({ signaling: 'Connecting', offer: 'Not sent', answer: 'Not received' });
  await authorizeLiveBroadcast(channelId, broadcastId, relaySessionId);
  health.update({ track: initialStream.getVideoTracks()[0]?.readyState ?? 'Missing' });
  const relayChannel = await subscribeRelayChannel(createRelayChannelKey(channelId, relaySessionId), onSubscribed,
    (status) => health.update({ signaling: status }));
  const peersByViewerId = new Map<string, RTCPeerConnection>();
  const pendingPeerSetupByViewerId = new Map<string, Promise<void>>();
  const pendingIceByViewerId = new Map<string, RTCIceCandidateInit[]>();
  const requestedViewers = new Set<string>();
  const viewerSetupTimers = new Map<string, number>();
  let currentStream = initialStream;
  let pendingStreamSwitch: { stream: MediaStream; promise: Promise<void> } | null = null;
  let currentPresentation: ReplayPresentationState = { mode: 'LIVE', speed: 1, metadata: null };
  let currentOverlay: BroadcastOverlayFrame | null = null;
  let streamPresentationMode: ReplayPresentationState['mode'] = 'LIVE';
  let hasInitialPresentation = false;
  let isClosed = false;
  let unsubscribeDirectory: () => void = () => undefined;
  const authorizationTimer: { id?: number } = {};
  let statsInFlight = false;
  const statsTimer = window.setInterval(() => {
    if (statsInFlight || isClosed) return;
    const peers = Array.from(peersByViewerId.values());
    const peer = peers[peers.length - 1];
    health.update({ peers: peers.length, track: currentStream.getVideoTracks()[0]?.readyState ?? 'Missing',
      ice: peer?.iceConnectionState ?? 'Not available', connection: peer?.connectionState ?? 'Not available' });
    if (!peers.length) { health.update({ bytes: null, frames: null }); return; }
    statsInFlight = true;
    void videoStats(peers, 'outbound-rtp').then((stats) => {
      if (!isClosed) health.update({ ...stats, statsError: false });
    }).catch(() => { if (!isClosed) health.update({ statsError: true }); })
      .finally(() => { statsInFlight = false; });
  }, 2000);

  const stopRelay = async () => {
    if (isClosed) return;
    isClosed = true;
    unsubscribeDirectory();
    clearLiveBroadcastAuthorization(channelId);
    if (authorizationTimer.id !== undefined) window.clearInterval(authorizationTimer.id);
    window.clearInterval(statsTimer);
    peersByViewerId.forEach((peer) => peer.close());
    peersByViewerId.clear();
    pendingIceByViewerId.clear();
    requestedViewers.clear();
    viewerSetupTimers.forEach((timer) => window.clearTimeout(timer));
    viewerSetupTimers.clear();
    try {
      await sendRelayMessage(relayChannel, { type: 'host-stop', ts: Date.now() }).catch(() => undefined);
      await relayChannel.unsubscribe();
    } finally {
      onClosed?.();
    }
  };
  const reauthorize = async () => {
    try {
      await authorizeLiveBroadcast(channelId, broadcastId, relaySessionId);
      if (isClosed) throw new Error('Broadcast relay is closed.');
    } catch (error) {
      await stopRelay();
      onError?.(relayErrorMessage(error, 'Broadcast authorization failed; relay stopped.'));
      throw error;
    }
  };
  // Recheck after subscribing so a restriction during setup fails closed.
  await reauthorize();
  markLiveBroadcastAuthorized(channelId);
  unsubscribeDirectory = subscribeToTdtvBroadcastDirectory(() => {
    const current = getTdtvBroadcastByChannelId(channelId);
    if (current && current.relaySessionId && current.relaySessionId !== relaySessionId) {
      void stopRelay().catch((error: unknown) => {
        onError?.(relayErrorMessage(error, 'Failed to close the replaced broadcast relay.'));
      });
    }
  });
  authorizationTimer.id = window.setInterval(() => {
    void reauthorize().catch(() => undefined);
  }, 10_000);

  const closeViewerPeer = (viewerId: string) => {
    const peer = peersByViewerId.get(viewerId);
    if (peer) {
      peersByViewerId.delete(viewerId);
      peer.close();
    }
    pendingIceByViewerId.delete(viewerId);
    requestedViewers.delete(viewerId);
    const timer = viewerSetupTimers.get(viewerId);
    if (timer !== undefined) window.clearTimeout(timer);
    viewerSetupTimers.delete(viewerId);
  };

  const addTracksToPeer = (peer: RTCPeerConnection, stream: MediaStream) => {
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      peer.addTrack(videoTrack, stream);
    }
    const audioTrack = stream.getAudioTracks()[0];
    if (audioTrack) {
      peer.addTrack(audioTrack, stream);
    } else {
      peer.addTransceiver('audio', { direction: 'sendonly', streams: [stream] });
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
    health.update({ offer: 'Sent' });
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
    await reauthorize();
    if (isClosed || !requestedViewers.has(viewerId)) return;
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
      const oldPeer = peersByViewerId.get(viewerId);
      if (oldPeer) {
        peersByViewerId.delete(viewerId);
        oldPeer.close();
      }
      health.update({ turn: 'Requesting', offer: 'Creating', answer: 'Not received' });
      const iceConfiguration = await getTemporaryIceConfiguration({
        onDiagnostic: () => onError?.('TURN credential fetch failed; using fallback ICE servers.')
      });
      health.update({ turn: iceRequestStatus(iceConfiguration) });
      if (pendingStreamSwitch) await pendingStreamSwitch.promise;
      if (isClosed || !requestedViewers.has(viewerId)) return;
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
        }).then(() => health.update({ candidatesSent: health.get().candidatesSent + 1 })).catch((error) => {
          health.update({ candidateSendFailures: health.get().candidateSendFailures + 1 });
          onError?.(relayErrorMessage(error, 'Failed to send host ICE candidate.'));
        });
      };

      peer.onconnectionstatechange = () => {
        if (peersByViewerId.get(viewerId) !== peer) return;
        health.update({ connection: peer.connectionState, ice: peer.iceConnectionState });
        if (peer.connectionState === 'connected') {
          const timer = viewerSetupTimers.get(viewerId);
          if (timer !== undefined) window.clearTimeout(timer);
          viewerSetupTimers.delete(viewerId);
        }
        if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected' || peer.connectionState === 'closed') {
          if (peersByViewerId.get(viewerId) === peer) closeViewerPeer(viewerId);
        }
      };
      peer.oniceconnectionstatechange = () => health.update({ ice: peer.iceConnectionState });

      const offer = await peer.createOffer();
      if (isClosed) return;
      await peer.setLocalDescription(offer);
      if (isClosed) return;
      await sendPeerOffer(viewerId, peer);
    })();

    pendingPeerSetupByViewerId.set(viewerId, setup);
    try {
      await setup;
    } catch (error) {
      closeViewerPeer(viewerId);
      health.update({ offer: 'Failed' });
      throw error;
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
      if (!requestedViewers.has(message.viewerId) && requestedViewers.size >= 256) {
        onError?.('Viewer connection capacity reached.');
        return;
      }
      requestedViewers.add(message.viewerId);
      if (!viewerSetupTimers.has(message.viewerId) && !peersByViewerId.has(message.viewerId)) {
        const viewerId = message.viewerId;
        viewerSetupTimers.set(viewerId, window.setTimeout(() => closeViewerPeer(viewerId), 60_000));
      }
      health.update({ requests: health.get().requests + 1 });
      void createPeerForViewer(message.viewerId)
        .then(async () => {
          await sendRelayMessage(relayChannel, {
            type: 'host-presentation-state',
            viewerId: message.viewerId,
            payload: currentPresentation,
            ts: Date.now()
          });
          await sendRelayMessage(relayChannel, {
            type: 'host-overlay-state',
            viewerId: message.viewerId,
            payload: currentOverlay,
            ts: Date.now()
          });
        })
        .catch((error) => onError?.(relayErrorMessage(error, 'Failed to initialize viewer relay.')));
      return;
    }

    if (message.type === 'viewer-answer' && message.viewerId && message.payload) {
      const peer = peersByViewerId.get(message.viewerId);
      if (!peer || peer.signalingState !== 'have-local-offer') return;
      void (async () => {
        try {
          await peer.setRemoteDescription(new RTCSessionDescription(message.payload as RTCSessionDescriptionInit));
          health.update({ answer: 'Received and applied' });
          await flushPendingIce(message.viewerId as string, peer);
        } catch (error) {
          onError?.(relayErrorMessage(error, 'Failed to apply viewer answer.'));
        }
      })();
      return;
    }

    if (message.type === 'viewer-ice' && message.viewerId && message.payload) {
      const peer = peersByViewerId.get(message.viewerId);
      health.update({ candidatesReceived: health.get().candidatesReceived + 1 });
      const candidate = message.payload as RTCIceCandidateInit;
      if (!peer || !peer.remoteDescription) {
        if (!requestedViewers.has(message.viewerId)) return;
        const pending = pendingIceByViewerId.get(message.viewerId) ?? [];
        if (pending.length < 128) pending.push(candidate);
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
    broadcastId,
    relaySessionId,
    subscribeHealth: health.subscribe,
    updateStream: async (stream: MediaStream) => {
      await reauthorize();
      while (pendingStreamSwitch) await pendingStreamSwitch.promise;
      if (currentStream === stream) {
        return;
      }
      const previousStream = currentStream;
      const previousPresentationMode = streamPresentationMode;
      currentStream = stream;
      health.update({ track: stream.getVideoTracks()[0]?.readyState ?? 'Missing' });
      const nextPresentationMode = currentPresentation.mode;
      const isReplayTransition = streamPresentationMode !== nextPresentationMode;
      const audioOnly = !isReplayTransition &&
        previousStream.getVideoTracks()[0] === stream.getVideoTracks()[0];
      streamPresentationMode = nextPresentationMode;
      const switching = (async () => {
        if (!audioOnly) {
          try {
            await sendRelayMessage(relayChannel, {
              type: isReplayTransition ? 'host-replay-transition' : 'host-camera-transition',
              ts: Date.now()
            });
          } catch (error) {
            onError?.(relayErrorMessage(error, 'Failed to notify viewers about the camera transition.'));
          }

          await new Promise<void>((resolve) => window.setTimeout(resolve, 220));
        }
        if (isClosed || currentStream !== stream) return;
        const nextVideoTrack = stream.getVideoTracks()[0] ?? null;
        const nextAudioTrack = stream.getAudioTracks()[0] ?? null;
        if (audioOnly) {
          const senders: RTCRtpSender[] = [];
          peersByViewerId.forEach((peer) => {
            peer.getTransceivers().forEach((transceiver) => {
              const kind = transceiver.sender.track?.kind ?? transceiver.receiver.track.kind;
              if (kind === 'audio') senders.push(transceiver.sender);
            });
          });
          const previousTracks = senders.map((sender) => sender.track);
          const results = await Promise.allSettled(senders.map((sender) => sender.replaceTrack(nextAudioTrack)));
          const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
          if (failure) {
            const rollback = await Promise.allSettled(senders.map((sender, index) =>
              results[index].status === 'fulfilled' ? sender.replaceTrack(previousTracks[index]) : Promise.resolve()
            ));
            if (rollback.some((result) => result.status === 'rejected')) {
              onError?.('Unable to restore audio for all viewers after the microphone switch failed.');
            }
            onError?.(relayErrorMessage(failure.reason, 'Failed to switch the live audio track.'));
            throw failure.reason;
          }
          return;
        }
        const replacements: { sender: RTCRtpSender; track: MediaStreamTrack | null }[] = [];
        peersByViewerId.forEach((peer) => {
          peer.getTransceivers().forEach((transceiver) => {
            const kind = transceiver.sender.track?.kind ?? transceiver.receiver.track.kind;
            const track = kind === 'video' ? nextVideoTrack : kind === 'audio' ? nextAudioTrack : undefined;
            if (track === undefined) return;
            replacements.push({ sender: transceiver.sender, track });
          });
        });
        const previousTracks = replacements.map(({ sender }) => sender.track);
        const results = await Promise.allSettled(replacements.map(({ sender, track }) => sender.replaceTrack(track)));
        const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
        if (failure) {
          const rollback = await Promise.allSettled(replacements.map(({ sender }, index) =>
            results[index].status === 'fulfilled' ? sender.replaceTrack(previousTracks[index]) : Promise.resolve()
          ));
          if (rollback.some((result) => result.status === 'rejected')) {
            onError?.('Unable to restore the previous camera for all viewers after the switch failed.');
          }
          onError?.(relayErrorMessage(failure.reason, 'Failed to switch the live camera.'));
          throw failure.reason;
        }
      })();
      pendingStreamSwitch = { stream, promise: switching };
      try {
        await switching;
      } catch (error) {
        if (currentStream === stream) {
          currentStream = previousStream;
          streamPresentationMode = previousPresentationMode;
        }
        throw error;
      } finally {
        if (pendingStreamSwitch?.promise === switching) pendingStreamSwitch = null;
      }
    },
    updatePresentation: async (presentation: ReplayPresentationState) => {
      currentPresentation = presentation;
      if (!hasInitialPresentation) {
        streamPresentationMode = presentation.mode;
        hasInitialPresentation = true;
      }
      await sendRelayMessage(relayChannel, {
        type: 'host-presentation-state',
        payload: presentation,
        ts: Date.now()
      });
    },
    updateOverlay: async (overlay: BroadcastOverlayFrame | null) => {
      currentOverlay = overlay;
      await sendRelayMessage(relayChannel, {
        type: 'host-overlay-state',
        payload: overlay,
        ts: Date.now()
      });
    },
    stop: stopRelay
  };
}

export async function createViewerChannelRelay(
  channelId: string,
  onStream: (stream: MediaStream | null) => void,
  onError?: (message: string) => void,
  onCameraTransition?: () => void,
  onDiagnostic?: (message: string) => void,
  onPresentation?: (presentation: ReplayPresentationState) => void,
  relaySessionId?: string,
  onReplayTransition?: () => void,
  onOverlay?: (overlay: BroadcastOverlayFrame | null) => void,
  onHostStop?: () => void,
  onHealth?: RelayHealthCallback
): Promise<ViewerChannelRelay> {
  const health = createRelayHealth(onHealth);
  health.update({ signaling: 'Connecting' });
  const relayChannel = await subscribeRelayChannel(createRelayChannelKey(channelId, relaySessionId), undefined,
    (status) => health.update({ signaling: status }));
  const viewerId = randomRelayId();
  let iceConfiguration: Awaited<ReturnType<typeof getTemporaryIceConfiguration>>;
  try {
    health.update({ turn: 'Requesting' });
    iceConfiguration = await getTemporaryIceConfiguration({
      onDiagnostic: () => onDiagnostic?.('TURN credential fetch failed; using fallback ICE servers.')
    });
    health.update({ turn: iceRequestStatus(iceConfiguration) });
  } catch (error) {
    await relayChannel.unsubscribe();
    throw error;
  }
  const peer = new RTCPeerConnection({ iceServers: iceConfiguration.iceServers });
  let isClosed = false;
  let hasReceivedOffer = false;
  let lastOfferSdp: string | undefined;
  let readyRetryTimer: number | null = null;
  let remoteDescriptionTask: Promise<void> | null = null;
  let deferredOffer: RTCSessionDescriptionInit | null = null;
  let incomingTrack: MediaStreamTrack | null = null;
  let statsInFlight = false;
  const statsTimer = window.setInterval(() => {
    if (isClosed || statsInFlight) return;
    health.update({ ice: peer.iceConnectionState, connection: peer.connectionState,
      track: incomingTrack ? `${incomingTrack.readyState}${incomingTrack.muted ? ' (muted)' : ''}` : 'Not received' });
    statsInFlight = true;
    void videoStats([peer], 'inbound-rtp').then((stats) => {
      if (!isClosed) health.update({ ...stats, statsError: false });
    }).catch(() => { if (!isClosed) health.update({ statsError: true }); })
      .finally(() => { statsInFlight = false; });
  }, 2000);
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
    health.update({ connection: peer.connectionState, ice: peer.iceConnectionState });
    if (peer.connectionState !== 'failed' && peer.connectionState !== 'disconnected') return;
    if (peer.connectionState === 'failed') {
      onError?.('The live video connection failed. Check the network and TURN relay configuration.');
    }
    onStream(null);
    hasReceivedOffer = false;
    startReadyRetry();
  };
  peer.oniceconnectionstatechange = () => health.update({ ice: peer.iceConnectionState });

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
    if (event.track?.kind === 'video') {
      incomingTrack = event.track;
      health.update({ track: `${event.track.readyState}${event.track.muted ? ' (muted)' : ''}` });
    }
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
    }).then(() => health.update({ candidatesSent: health.get().candidatesSent + 1 })).catch((error) => {
      health.update({ candidateSendFailures: health.get().candidateSendFailures + 1 });
      onError?.(relayErrorMessage(error, 'Failed to send viewer ICE candidate.'));
    });
  };

  const handleHostOffer = (offer: RTCSessionDescriptionInit) => {
    if (remoteDescriptionTask) {
      deferredOffer = offer;
      return;
    }
    if (hasReceivedOffer && offer.sdp === lastOfferSdp) {
      if (peer.localDescription?.type === 'answer') {
        void sendRelayMessage(relayChannel, { type: 'viewer-answer', viewerId,
          payload: peer.localDescription.toJSON(), ts: Date.now() }).catch(() => {
          health.update({ answer: 'Resend failed' });
        });
      }
      return;
    }
    if (peer.signalingState !== 'stable') return;
    health.update({ offer: 'Received', answer: 'Creating' });
    hasReceivedOffer = true;
    lastOfferSdp = offer.sdp;
    if (readyRetryTimer !== null) {
      window.clearInterval(readyRetryTimer);
      readyRetryTimer = null;
    }
    void (async () => {
      remoteDescriptionTask = (async () => {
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
        health.update({ answer: 'Sent' });
      })();
      try {
        await remoteDescriptionTask;
      } catch (error) {
        health.update({ answer: 'Failed' });
        onError?.(relayErrorMessage(error, 'Failed to answer host relay offer.'));
        hasReceivedOffer = false;
        startReadyRetry();
      } finally {
        remoteDescriptionTask = null;
        const nextOffer = deferredOffer;
        deferredOffer = null;
        if (nextOffer && !isClosed) handleHostOffer(nextOffer);
      }
    })();
  };

  relayChannel.on('broadcast', { event: 'relay' }, ({ payload }) => {
    const message = payload as RelayMessage;
    if (!message || typeof message.type !== 'string') return;

    if (message.type === 'host-stop') {
      if (!isClosed) {
        onHostStop?.();
        onStream(null);
        onPresentation?.({ mode: 'LIVE', speed: 1, metadata: null });
        onOverlay?.(null);
        hasReceivedOffer = false;
        deferredOffer = null;
        pendingIceCandidates.length = 0;
        startReadyRetry();
      }
      return;
    }

    if (message.type === 'host-camera-transition') {
      onCameraTransition?.();
      return;
    }

    if (message.type === 'host-replay-transition') {
      if (!isClosed) onReplayTransition?.();
      return;
    }

    if (message.type === 'host-presentation-state' && message.payload) {
      if ((!message.viewerId || message.viewerId === viewerId) && isReplayPresentationState(message.payload)) {
        const presentation = message.payload;
        onPresentation?.(presentation);
      }
      return;
    }

    if (message.type === 'host-overlay-state') {
      if ((!message.viewerId || message.viewerId === viewerId) &&
        (message.payload === null || isMatchOverlay(message.payload))) {
        onOverlay?.(message.payload);
      }
      return;
    }

    if (!message.viewerId || message.viewerId !== viewerId) return;

    if (message.type === 'host-offer' && message.payload) {
      handleHostOffer(message.payload as RTCSessionDescriptionInit);
      return;
    }

    if (message.type === 'host-ice' && message.payload) {
      health.update({ candidatesReceived: health.get().candidatesReceived + 1 });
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
    window.clearInterval(statsTimer);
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
      window.clearInterval(statsTimer);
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
