import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useParams } from 'react-router-dom';
import {
  createPairSignalClient,
  generatePairSessionId,
  getPairingAvailabilityError,
  type PairSignalClient,
  type PairSignalMessage
} from '@/lib/webrtcPairing';
import { isSupabaseConfigured } from '@/lib/supabase';
import { createApplicationReport } from '@/lib/applicationReports';
import { getTemporaryIceConfiguration } from '@/lib/turnIce';
import { describeIceCandidate, describeSelectedCandidatePair } from '@/lib/webrtcDiagnostics';
import BroadcastPreviewOverlay from '@/components/BroadcastPreviewOverlay';
import { createPreviewStateReceiver, REMOTE_PREVIEW_CHANNEL, type RemoteCameraPreviewState } from '@/lib/remoteCameraPreview';
import { REMOTE_CAMERA_STATUS_CHANNEL, sendBrowserCameraStatus } from '@/lib/remoteCameraStatus';
import { getPublicAssetPath } from '@/lib/appPaths';
import { usePreviewFullscreen } from '@/lib/usePreviewFullscreen';
import './CameraSender.css';

type CameraSectionKey = 'pairCode' | 'preview';

declare global {
  interface Window {
    __tdiabReconnectCamera?: () => void;
    __tdiabStopCamera?: () => void;
    __tdiabCameraState?: () => 'connected' | 'connecting' | 'disconnected';
  }
}

export default function CameraSender() {
  const { pairCode = '' } = useParams<{ pairCode: string }>();
  const normalizedPairCode = useMemo(() => pairCode.trim().toUpperCase(), [pairCode]);
  const [pairInput, setPairInput] = useState(normalizedPairCode);
  const effectivePairCode = useMemo(
    () => (pairInput || normalizedPairCode).trim().toUpperCase(),
    [normalizedPairCode, pairInput]
  );
  const [status, setStatus] = useState('Waiting to connect');
  const [error, setError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [isSessionActive, setIsSessionActive] = useState(false);
  const [broadcastPreview, setBroadcastPreview] = useState<RemoteCameraPreviewState | null>(null);
  const [previewStageWidth, setPreviewStageWidth] = useState(0);
  const [openSections, setOpenSections] = useState<Record<CameraSectionKey, boolean>>({
    pairCode: true,
    preview: true
  });
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const signalClientRef = useRef<PairSignalClient | null>(null);
  const previewShellRef = useRef<HTMLDivElement | null>(null);
  const previewFullscreen = usePreviewFullscreen(previewShellRef, openSections.preview);
  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const pendingIceCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const senderSessionIdRef = useRef('');
  const hostSessionIdRef = useRef('');
  const manualStopRef = useRef(false);
  const hasActivatedSessionRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const readyTimerRef = useRef<number | null>(null);
  const connectionTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const sessionGenerationRef = useRef(0);
  const signalQueueRef = useRef<Promise<void>>(Promise.resolve());
  const isConnectingRef = useRef(false);
  const isConnectedRef = useRef(false);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const stopSessionRef = useRef<(notifyHost?: boolean) => Promise<void>>(async () => undefined);
  const connectCameraRef = useRef<(mode?: 'manual' | 'auto') => Promise<void>>(async () => undefined);

  const heroStateLabel = isConnected ? 'LIVE' : isConnecting ? 'LINKING' : error ? 'ATTENTION' : 'READY';
  const heroStateTone = isConnected ? 'live' : isConnecting ? 'linking' : error ? 'attention' : 'ready';
  const reportSenderConnectionEvent = (
    stage: string,
    detail: string,
    severity: 'INFO' | 'WARN' | 'ERROR' | 'FATAL' = 'INFO',
    pairCodeOverride?: string
  ) => {
    const pairCode = pairCodeOverride ?? effectivePairCode ?? 'pending';
    void createApplicationReport({
      occurred_at: new Date().toISOString(),
      source: 'web-sender-connection',
      severity,
      title: `Sender connection event: ${stage}`,
      summary: detail,
      exception_class: 'SenderConnectionEvent',
      message: detail,
      stack_trace: `stage=${stage}; pairCode=${pairCode}; detail=${detail}`,
      thread_name: 'main',
      package_name: 'web.tdiab.sender',
      app_name: 'TDTV Sender',
      version_name: '1.0',
      version_code: 1,
      build_type: import.meta.env.MODE || 'web',
      device_model: navigator.userAgent,
      device_manufacturer: navigator.platform,
      android_version: 'n/a',
      sdk_int: 0,
      file_path: `sender:${pairCode}`,
      upload_status: 'synced'
    });
  };

  const describeSenderPeerState = (peer: RTCPeerConnection | null | undefined) => {
    if (!peer) return 'peer=none';
    return `peerState=${peer.connectionState}; iceState=${peer.iceConnectionState}; signalingState=${peer.signalingState}; gatheringState=${peer.iceGatheringState}`;
  };

  const toggleSection = (key: CameraSectionKey) => {
    setOpenSections((current) => ({
      ...current,
      [key]: !current[key]
    }));
  };

  const notifyNativeStatus = (nextStatus: string) => {
    const bridge = (window as Window & {
      AndroidSender?: { onStatusChanged?: (status: string) => void };
    }).AndroidSender;
    if (!bridge?.onStatusChanged) return;
    bridge.onStatusChanged(nextStatus);
  };

  const notifyNativeConnection = (connected: boolean) => {
    const bridge = (window as Window & {
      AndroidSender?: { onConnectionStateChanged?: (connected: string) => void };
    }).AndroidSender;
    if (!bridge?.onConnectionStateChanged) return;
    bridge.onConnectionStateChanged(connected ? 'connected' : 'disconnected');
  };

  const clearReconnectTimer = () => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  };

  const clearConnectionTimers = () => {
    if (readyTimerRef.current !== null) window.clearTimeout(readyTimerRef.current);
    if (connectionTimerRef.current !== null) window.clearTimeout(connectionTimerRef.current);
    readyTimerRef.current = null;
    connectionTimerRef.current = null;
  };

  const scheduleReconnect = (delay?: number) => {
    if (manualStopRef.current || !hasActivatedSessionRef.current || reconnectTimerRef.current !== null) return;
    const wait = delay ?? Math.min(30_000, 2_000 * 2 ** Math.min(reconnectAttemptsRef.current, 4));
    reconnectAttemptsRef.current += 1;
    setStatus(`Connection interrupted. Retrying in ${Math.ceil(wait / 1000)}s…`);
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null;
      if (!manualStopRef.current) void connectCameraRef.current('auto');
    }, wait);
  };

  const releaseWakeLock = async () => {
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    if (!lock) return;
    try {
      await lock.release();
    } catch {
      // ignore wake lock release errors during teardown
    }
  };

  const requestWakeLock = async () => {
    if (wakeLockRef.current || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    const generation = sessionGenerationRef.current;
    try {
      const wakeLockApi = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      const lock = await wakeLockApi.wakeLock?.request('screen');
      if (lock) {
        if (manualStopRef.current || generation !== sessionGenerationRef.current || wakeLockRef.current) {
          await lock.release();
        } else {
          wakeLockRef.current = lock;
        }
      }
    } catch {
      // best effort only; continue without wake lock when unavailable
    }
  };

  const flushPendingIceCandidates = async (peer: RTCPeerConnection) => {
    if (pendingIceCandidatesRef.current.length === 0) return;
    const queuedCandidates = [...pendingIceCandidatesRef.current];
    pendingIceCandidatesRef.current = [];
    setBroadcastPreview(null);

    for (const candidate of queuedCandidates) {
      try {
        await peer.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        pendingIceCandidatesRef.current.push(candidate);
      }
    }
  };

  const stopSession = async (notifyHost = true) => {
    sessionGenerationRef.current += 1;
    clearReconnectTimer();
    clearConnectionTimers();
    const signalClient = signalClientRef.current;
    const senderSessionId = senderSessionIdRef.current;
    signalClientRef.current = null;
    senderSessionIdRef.current = '';
    hostSessionIdRef.current = '';
    const peer = peerRef.current;
    peerRef.current = null;
    const stream = streamRef.current;
    streamRef.current = null;
    peer?.close();
    stream?.getTracks().forEach((track) => track.stop());
    if (previewRef.current) {
      previewRef.current.srcObject = null;
    }
    pendingIceCandidatesRef.current = [];
    setIsConnected(false);
    isConnectedRef.current = false;
    setStatus('Disconnected');
    await releaseWakeLock();
    if (notifyHost && signalClient) {
      try {
        await signalClient.send({ type: 'stop', from: 'sender', ts: Date.now(), sessionId: senderSessionId });
      } catch (error) {
        console.warn('Unable to notify the host that the camera stopped.', error);
      }
    }
    signalClient?.close();
  };
  stopSessionRef.current = stopSession;

  useEffect(() => {
    setPairInput(normalizedPairCode);
  }, [normalizedPairCode]);

  useEffect(() => {
    const video = previewRef.current;
    if (!video || !streamRef.current) return;
    video.srcObject = streamRef.current;
    void video.play().catch((error: unknown) => {
      console.error('Unable to resume camera preview.', error);
      setStatus('Camera is active but browser autoplay is blocked.');
    });
  }, [openSections.preview]);

  useEffect(() => {
    const stage = previewStageRef.current;
    if (!stage) return;
    const updateWidth = () => setPreviewStageWidth(stage.clientWidth);
    updateWidth();
    window.addEventListener('resize', updateWidth);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateWidth);
    observer?.observe(stage);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateWidth);
    };
  }, [openSections.preview]);

  useEffect(() => {
    return () => {
      clearReconnectTimer();
    };
  }, []);

  useEffect(() => {
    isConnectingRef.current = isConnecting;
  }, [isConnecting]);

  useEffect(() => {
    isConnectedRef.current = isConnected;
  }, [isConnected]);

  useEffect(() => {
    notifyNativeStatus(status);
  }, [status]);

  useEffect(() => {
    notifyNativeConnection(isConnected);
  }, [isConnected]);

  useEffect(() => {
    window.__tdiabReconnectCamera = () => {
      if (!hasActivatedSessionRef.current) return;
      if (manualStopRef.current) return;
      void connectCameraRef.current('auto');
    };
    window.__tdiabStopCamera = () => {
      manualStopRef.current = true;
      setIsSessionActive(false);
      void stopSessionRef.current();
    };
    window.__tdiabCameraState = () => {
      if (isConnectingRef.current) return 'connecting';
      if (isConnectedRef.current) return 'connected';
      return 'disconnected';
    };

    return () => {
      delete window.__tdiabReconnectCamera;
      delete window.__tdiabStopCamera;
      delete window.__tdiabCameraState;
    };
  }, []);

  useEffect(() => {
    return () => {
      manualStopRef.current = true;
      hasActivatedSessionRef.current = false;
      void stopSessionRef.current();
    };
  }, []);

  const handleSignalMessage = async (message: PairSignalMessage) => {
    if (message.from !== 'host') return;

    if (message.sessionId) {
      if (hostSessionIdRef.current && message.sessionId !== hostSessionIdRef.current) {
        reportSenderConnectionEvent(
          'host-session-stale',
          `Ignoring stale host signal session ${message.sessionId}; active session is ${hostSessionIdRef.current}.`,
          'WARN'
        );
        return;
      }
      hostSessionIdRef.current = message.sessionId;
    }

    const peer = peerRef.current;
    const signalClient = signalClientRef.current;
    if (!peer || !signalClient) return;
    try {
      if (message.type === 'offer') {
        const offer = message.payload as RTCSessionDescriptionInit;
        if (!message.sessionId || message.sessionId !== hostSessionIdRef.current) {
          reportSenderConnectionEvent('offer-ignored-missing-session', 'Ignored host offer without an active sender session.', 'WARN');
          return;
        }
        if (peer.signalingState !== 'stable' || peer.remoteDescription) {
          reportSenderConnectionEvent(
            'offer-ignored-unstable',
            `Ignored host offer because peer state was not stable; ${describeSenderPeerState(peer)}`,
            'WARN'
          );
          return;
        }
        reportSenderConnectionEvent(
          'offer-received',
          `Received host offer for session=${message.sessionId}; ${describeSenderPeerState(peer)}`
        );
        await peer.setRemoteDescription(new RTCSessionDescription(offer));
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        await signalClient.send({
          type: 'answer',
          from: 'sender',
          payload: answer,
          ts: Date.now(),
          sessionId: senderSessionIdRef.current || hostSessionIdRef.current
        });
        reportSenderConnectionEvent(
          'answer-sent',
          `Sender answer sent to host; session=${senderSessionIdRef.current || hostSessionIdRef.current}; ${describeSenderPeerState(peer)}`
        );
        setStatus('Answer sent. Finishing connection...');
        await flushPendingIceCandidates(peer);
        return;
      }
      if (message.type === 'ice' && message.payload) {
        const candidate = message.payload as RTCIceCandidateInit;
        reportSenderConnectionEvent(
          'host-ice-received',
          `Received host ICE candidate; ${describeIceCandidate(candidate)}; ${describeSenderPeerState(peer)}`
        );
        if (peer.remoteDescription) {
          await peer.addIceCandidate(new RTCIceCandidate(candidate));
          reportSenderConnectionEvent(
            'host-ice-applied',
            `Applied host ICE candidate; ${describeIceCandidate(candidate)}; ${describeSenderPeerState(peer)}`
          );
        } else {
          pendingIceCandidatesRef.current.push(candidate);
          reportSenderConnectionEvent(
            'host-ice-queued',
            `Queued host ICE candidate until remote description is set; ${describeIceCandidate(candidate)}; ${describeSenderPeerState(peer)}`
          );
        }
        return;
      }
      if (message.type === 'stop') {
        reportSenderConnectionEvent('host-stop', 'Host requested sender stop.', 'WARN');
        manualStopRef.current = true;
        hasActivatedSessionRef.current = false;
        setIsSessionActive(false);
        await stopSession(false);
      }
    } catch (err) {
      reportSenderConnectionEvent(
        'signal-processing-failed',
        err instanceof Error ? err.message : 'Failed to process host signal.',
        'ERROR'
      );
      setError(err instanceof Error ? err.message : 'Failed to process host signal.');
    }
  };

  const connectCamera = async (mode: 'manual' | 'auto' = 'manual') => {
    if (isConnectingRef.current) return;
    const nextPairCode = effectivePairCode;
    if (!nextPairCode) {
      setError('Enter a valid pair code to connect your camera.');
      return;
    }
    if (!isSupabaseConfigured) {
      const nextPairingError = getPairingAvailabilityError();
      setError(nextPairingError ?? 'Remote camera pairing requires Supabase realtime signaling.');
      setStatus('Unavailable: Supabase signaling not configured');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('This browser does not support camera capture.');
      return;
    }

    if (mode === 'manual') {
      manualStopRef.current = false;
      hasActivatedSessionRef.current = true;
      reconnectAttemptsRef.current = 0;
      setIsSessionActive(true);
    }

    setIsConnecting(true);
    isConnectingRef.current = true;
    setError(null);
    setStatus(mode === 'auto' ? 'Reconnecting camera…' : 'Opening camera...');
    let retry = false;
    let generation = sessionGenerationRef.current;
    try {
      clearReconnectTimer();
      const stopping = stopSession(false);
      generation = sessionGenerationRef.current;
      await stopping;
      if (manualStopRef.current || generation !== sessionGenerationRef.current) return;
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
      });
      if (manualStopRef.current || generation !== sessionGenerationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      if (!stream.getVideoTracks().length) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error('No video track was produced by the selected camera. Try another camera or browser.');
      }
      streamRef.current = stream;
      if (previewRef.current) {
        previewRef.current.srcObject = stream;
        previewRef.current.muted = true;
        previewRef.current.playsInline = true;
        try {
          await previewRef.current.play();
        } catch {
          setStatus('Camera is active but browser autoplay is blocked.');
        }
      }

      senderSessionIdRef.current = generatePairSessionId();
      signalQueueRef.current = Promise.resolve();
      const signalClient = await createPairSignalClient(nextPairCode, (message) => {
        signalQueueRef.current = signalQueueRef.current.then(async () => {
          if (generation === sessionGenerationRef.current && !manualStopRef.current) await handleSignalMessage(message);
        }).catch((failure: unknown) => {
          if (generation === sessionGenerationRef.current) {
            setError(failure instanceof Error ? failure.message : 'Camera signaling failed.');
            scheduleReconnect();
          }
        });
      });
      if (manualStopRef.current || generation !== sessionGenerationRef.current) {
        signalClient.close();
        return;
      }
      signalClientRef.current = signalClient;
      reportSenderConnectionEvent('signal-client-ready', `Signal client ready using ${signalClient.transport}.`, 'INFO', nextPairCode);

      const turnIceConfiguration = await getTemporaryIceConfiguration({
        onDiagnostic: (message) => {
          reportSenderConnectionEvent('turn-ice-config-fallback', message, 'WARN', nextPairCode);
        }
      });
      if (manualStopRef.current || generation !== sessionGenerationRef.current) return;
      reportSenderConnectionEvent(
        'turn-ice-config',
        `Sender using ${turnIceConfiguration.source === 'cloudflare-turn' ? 'temporary Cloudflare' : 'legacy fallback'} ICE configuration; serverCount=${turnIceConfiguration.iceServers.length}.`,
        turnIceConfiguration.source === 'cloudflare-turn' ? 'INFO' : 'WARN',
        nextPairCode
      );

      const peer = new RTCPeerConnection({ iceServers: turnIceConfiguration.iceServers });
      peerRef.current = peer;
      peer.ondatachannel = (event) => {
        const channel = event.channel;
        if (channel.label === REMOTE_CAMERA_STATUS_CHANNEL) {
          channel.onopen = () => sendBrowserCameraStatus(channel);
          channel.onerror = (error) => console.error('Remote camera status channel failed.', error);
          return;
        }
        if (channel.label !== REMOTE_PREVIEW_CHANNEL) return;
        const receive = createPreviewStateReceiver((state) => {
          if (peerRef.current === peer) setBroadcastPreview(state);
        });
        channel.onmessage = (message) => receive(message.data);
        channel.onclose = () => {
          if (peerRef.current === peer) setBroadcastPreview(null);
        };
        channel.onerror = (error) => console.error('Remote camera preview channel failed.', error);
      };
      stream.getTracks().forEach((track) => peer.addTrack(track, stream));
      peer.onicecandidate = (event) => {
        if (peerRef.current !== peer || manualStopRef.current) return;
        if (!event.candidate) {
          reportSenderConnectionEvent(
            'sender-ice-gathering-complete',
            `Sender ICE gathering completed; ${describeSenderPeerState(peer)}`,
            'INFO',
            nextPairCode
          );
          return;
        }
        reportSenderConnectionEvent(
          'sender-ice-generated',
          `Generated local ICE candidate; ${describeIceCandidate(event.candidate)}; ${describeSenderPeerState(peer)}`,
          'INFO',
          nextPairCode
        );
        if (!signalClientRef.current) return;
        void signalClientRef.current.send({
          type: 'ice',
          from: 'sender',
          payload: event.candidate.toJSON(),
          ts: Date.now(),
          sessionId: senderSessionIdRef.current
        }).catch((failure: unknown) => {
          reportSenderConnectionEvent('sender-ice-send-failed', failure instanceof Error ? failure.message : 'Unable to send ICE candidate.', 'WARN', nextPairCode);
        });
        reportSenderConnectionEvent(
          'sender-ice-dispatched',
          `Dispatched local ICE candidate to host; ${describeIceCandidate(event.candidate)}; session=${senderSessionIdRef.current}; ${describeSenderPeerState(peer)}`,
          'INFO',
          nextPairCode
        );
      };
      peer.onconnectionstatechange = () => {
        if (peerRef.current !== peer || manualStopRef.current) return;
        reportSenderConnectionEvent(
          'sender-connection-state',
          `Sender peer connection state=${peer.connectionState}; ${describeSenderPeerState(peer)}`,
          peer.connectionState === 'failed' ? 'WARN' : 'INFO',
          nextPairCode
        );
        if (peer.connectionState === 'connected') {
          clearReconnectTimer();
          clearConnectionTimers();
          reconnectAttemptsRef.current = 0;
          setError(null);
          void describeSelectedCandidatePair(peer).then((summary) => {
            if (!summary) return;
            reportSenderConnectionEvent('sender-selected-candidate-pair', `${summary}; ${describeSenderPeerState(peer)}`, 'INFO', nextPairCode);
          });
        }
        if (peer.connectionState === 'connected') {
          setIsConnected(true);
          isConnectedRef.current = true;
          setStatus('Live connection established');
          setOpenSections((current) => ({
            ...current,
            pairCode: false,
            preview: true
          }));
          void requestWakeLock();
        } else if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected') {
          setStatus(`Connection ${peer.connectionState}`);
          setIsConnected(false);
          isConnectedRef.current = false;
          scheduleReconnect(peer.connectionState === 'disconnected' ? 5_000 : undefined);
        }
      };
      peer.oniceconnectionstatechange = () => {
        reportSenderConnectionEvent(
          'sender-ice-connection-state',
          `Sender ICE connection state=${peer.iceConnectionState}; ${describeSenderPeerState(peer)}`,
          peer.iceConnectionState === 'failed' ? 'WARN' : 'INFO',
          nextPairCode
        );
        if (peer.iceConnectionState === 'connected' || peer.iceConnectionState === 'completed') {
          void describeSelectedCandidatePair(peer).then((summary) => {
            if (!summary) return;
            reportSenderConnectionEvent('sender-selected-candidate-pair', `${summary}; ${describeSenderPeerState(peer)}`, 'INFO', nextPairCode);
          });
        }
      };
      peer.onicegatheringstatechange = () => {
        reportSenderConnectionEvent(
          'sender-ice-gathering-state',
          `Sender ICE gathering state=${peer.iceGatheringState}; ${describeSenderPeerState(peer)}`,
          'INFO',
          nextPairCode
        );
      };
      peer.onnegotiationneeded = () => {
        // wait for host to send the offer; sender completes negotiation when it arrives
      };

      stream.getTracks().forEach((track) => {
        track.onended = () => {
          if (manualStopRef.current || streamRef.current !== stream) return;
          setStatus('Camera track ended. Reconnecting…');
          scheduleReconnect();
        };
      });

      const sendReadySignal = async (attempt: number) => {
        const isConnected = () => peer.connectionState === 'connected';
        if (peerRef.current !== peer || manualStopRef.current || generation !== sessionGenerationRef.current || isConnected()) return;
        try {
          await signalClient.send({ type: 'ready', from: 'sender', ts: Date.now(), sessionId: senderSessionIdRef.current });
        } catch (failure) {
          reportSenderConnectionEvent('ready-send-failed', failure instanceof Error ? failure.message : 'Unable to send ready signal.', 'WARN', nextPairCode);
        }

        if (peerRef.current !== peer || manualStopRef.current || generation !== sessionGenerationRef.current || isConnected()) return;
        if (attempt < 3) {
          readyTimerRef.current = window.setTimeout(() => {
            readyTimerRef.current = null;
            void sendReadySignal(attempt + 1);
          }, 1200);
        }
      };

      await sendReadySignal(1);
      if (manualStopRef.current || generation !== sessionGenerationRef.current || peerRef.current !== peer || peer.connectionState === 'connected') return;
      connectionTimerRef.current = window.setTimeout(() => {
        connectionTimerRef.current = null;
        if (peerRef.current === peer && peer.connectionState !== 'connected') scheduleReconnect();
      }, 20_000);
      reportSenderConnectionEvent('sender-ready', 'Sender ready signal sent and waiting for host offer.', 'INFO', nextPairCode);
      setStatus('Camera ready. Waiting for host offer...');
    } catch (err) {
      if (manualStopRef.current || generation !== sessionGenerationRef.current) return;
      reportSenderConnectionEvent(
        'sender-connect-failed',
        err instanceof Error ? err.message : 'Unable to start camera sender session.',
        'ERROR',
        nextPairCode
      );
      setError(err instanceof Error ? err.message : 'Unable to start camera sender session.');
      retry = !manualStopRef.current;
    } finally {
      setIsConnecting(false);
      isConnectingRef.current = false;
      if (retry) scheduleReconnect();
    }
  };
  connectCameraRef.current = connectCamera;

  useEffect(() => {
    const tryReconnect = () => {
      if (!hasActivatedSessionRef.current) return;
      if (manualStopRef.current) return;
      if (document.visibilityState === 'hidden') return;
      const stream = streamRef.current;
      const tracksLive = Boolean(stream?.getVideoTracks().some((track) => track.readyState === 'live'));
      const peerState = peerRef.current?.connectionState;
      const healthy = tracksLive && (peerState === 'connected' || peerState === 'connecting');
      if (healthy || isConnectingRef.current) return;
      scheduleReconnect(500);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        tryReconnect();
      }
    };

    window.addEventListener('focus', tryReconnect);
    window.addEventListener('online', tryReconnect);
    window.addEventListener('pageshow', tryReconnect);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('focus', tryReconnect);
      window.removeEventListener('online', tryReconnect);
      window.removeEventListener('pageshow', tryReconnect);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [normalizedPairCode]);

  return (
    <section className="camera-remote-page">
      <header className="camera-remote-header">
        <div className="camera-remote-brandbar">
          <div className="camera-remote-brand">
            <img src={getPublicAssetPath('images/tdtv-header-logo.png')} alt="TDTV" />
            <span>Live Billiards Tournaments</span>
          </div>
          <div className="camera-remote-brand-copy">
            <h1>Remote Camera</h1>
            <p>Capture • Stream • TDTV</p>
          </div>
        </div>
      </header>

      <section className={`camera-hero-card camera-hero-card--${heroStateTone}`}>
        <div className="camera-hero-head">
          <div className={`camera-live-pill camera-live-pill--${heroStateTone}`}>
            <span className="camera-live-pill-dot" />
            <strong>{heroStateLabel}</strong>
          </div>
        </div>

        <div className="camera-hero-brief" role="status" aria-live="polite">
          <div>
            <span>Status</span>
            <strong>{status}</strong>
          </div>
        </div>
      </section>

      <button
        type="button"
        className={`camera-primary-action ${isSessionActive ? 'camera-primary-action--stop' : 'camera-primary-action--start'}`}
        onClick={() => {
          if (isSessionActive) {
            manualStopRef.current = true;
            hasActivatedSessionRef.current = false;
            setIsSessionActive(false);
            void stopSession();
            return;
          }
          void connectCamera('manual');
        }}
      >
        {isSessionActive ? 'Stop Camera' : isConnecting ? 'Connecting…' : 'Connect Camera'}
      </button>

      {error ? (
        <p className="camera-remote-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="camera-section-stack">
        <section className="camera-collapsible-card">
          <button type="button" className="camera-collapsible-head" onClick={() => toggleSection('pairCode')} aria-expanded={openSections.pairCode}>
            <div>
              <strong>{isConnected ? 'Pair Code (Not Needed)' : 'Pair Code'}</strong>
              <span>{isConnected ? 'Camera is currently connected.' : 'Use this code from the host broadcast tab.'}</span>
            </div>
            <span className="camera-collapsible-chevron">{openSections.pairCode ? '▾' : '▸'}</span>
          </button>
          {openSections.pairCode ? (
            <div className="camera-collapsible-body">
              <div className="camera-pair-code-panel">
                {isConnected ? (
                  <strong>{effectivePairCode || 'Ready'}</strong>
                ) : (
                  <input
                    type="text"
                    inputMode="text"
                    maxLength={8}
                    className="camera-pair-code-input"
                    value={pairInput}
                    onChange={(event) => setPairInput(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))}
                    placeholder="Enter pair code"
                    aria-label="Pair code"
                  />
                )}
                <p>
                  {isConnected
                    ? 'The camera is already live and paired with the host device.'
                    : 'Enter the pair code shown on the host device.'}
                </p>
              </div>
            </div>
          ) : null}
        </section>

        <section className="camera-collapsible-card">
          <button type="button" className="camera-collapsible-head" onClick={() => toggleSection('preview')} aria-expanded={openSections.preview}>
            <div>
              <strong>Camera Preview</strong>
              <span>Frame the table so overlays and players stay readable.</span>
            </div>
            <span className="camera-collapsible-chevron">{openSections.preview ? '▾' : '▸'}</span>
          </button>
          {openSections.preview ? (
            <div className="camera-collapsible-body">
              <section className="camera-preview-card">
                <div className="camera-preview-head">
                  <strong>Live preview</strong>
                </div>
                <div className={`camera-preview-fullscreen-shell ${previewFullscreen.expanded ? 'camera-preview-fullscreen-shell--expanded' : ''}`} ref={previewShellRef}>
                  <div
                    className="camera-remote-preview-stage"
                    ref={previewStageRef}
                    style={{
                      aspectRatio: broadcastPreview?.aspectRatio ?? 16 / 7,
                      maxWidth: previewFullscreen.isFullscreen ? `calc(100vh * ${broadcastPreview?.aspectRatio ?? 16 / 7})` : undefined
                    }}
                  >
                    <video ref={previewRef} className="camera-sender-preview" autoPlay muted playsInline controls={false} />
                    {broadcastPreview && previewStageWidth > 0 ? (
                      <div
                        className={`camera-remote-overlay-scale camera-remote-overlay-scale--${broadcastPreview.viewportWidth <= 560 ? 'narrow' : 'wide'}`}
                        style={{
                          width: broadcastPreview.stageWidth,
                          height: broadcastPreview.stageWidth / broadcastPreview.aspectRatio,
                          transform: `scale(${previewStageWidth / broadcastPreview.stageWidth})`,
                          '--broadcast-viewport-unit': `${broadcastPreview.viewportWidth / 100}px`
                        } as CSSProperties}
                      >
                        <BroadcastPreviewOverlay frame={broadcastPreview.frame} tdLogos={broadcastPreview.tdLogos} />
                      </div>
                    ) : (
                      <BroadcastPreviewOverlay frame={null} />
                    )}
                  </div>
                  <button type="button" className="camera-preview-fullscreen" onClick={() => void previewFullscreen.toggle()} aria-pressed={previewFullscreen.isFullscreen}>
                    {previewFullscreen.isFullscreen ? 'Exit full screen' : 'Full screen'}
                  </button>
                  {previewFullscreen.error && <div className="camera-preview-fullscreen-error" role="alert">{previewFullscreen.error}</div>}
                </div>
                <p className="camera-preview-note">
                  {isConnected && (!broadcastPreview || !broadcastPreview.available)
                    ? 'Waiting for the host broadcast preview.'
                    : isConnected && broadcastPreview && !broadcastPreview.isSelected
                      ? 'The host has selected a different camera. This view shows your camera with the broadcast overlays.'
                      : 'Keep the cue ball, object balls, and player approach lanes visible. A slightly wider frame is safer than an aggressive crop.'}
                </p>
              </section>
            </div>
          ) : null}
        </section>
      </div>
    </section>
  );
}
