import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Rewind } from 'lucide-react';
import {
  type BroadcastRuntimeConfig,
  BroadcastStatus,
  deriveBroadcastChannelsFromTournaments,
  getBroadcastPublicationByChannelId,
  getBroadcastChannelById,
  getPublishedBroadcastLiveStream,
  getBroadcastChannels,
  getBroadcastRuntimeConfig,
  subscribeToBroadcastPublications
} from '@/lib/broadcast';
import {
  createViewerChannelRelay,
  type ReplayPresentationState,
  type ViewerChannelRelay
} from '@/lib/liveRelay';
import { useTournamentStore } from '@/store/tournamentStore';
import { ReplayStinger, useReplayStinger } from '@/components/ReplayStinger';
import TdBroadcastLogos from '@/components/TdBroadcastLogos';
import { useTdBroadcastLogos } from '@/lib/useTdBroadcastLogos';
import { useBroadcastSounds } from '@/lib/broadcastSounds';
import './BroadcastView.css';

type FullscreenDoc = Document & {
  webkitFullscreenElement?: Element;
  msFullscreenElement?: Element;
  webkitExitFullscreen?: () => Promise<void> | void;
  msExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
};

export default function BroadcastView() {
  const { id } = useParams<{ id: string }>();
  const { tournaments } = useTournamentStore();
  const [, setPublicationVersion] = useState(0);
  const derivedChannels = deriveBroadcastChannelsFromTournaments(tournaments);
  const channel = useMemo(() => {
    if (id) {
      return derivedChannels.find((item) => item.id === id) ?? derivedChannels[0] ?? getBroadcastChannelById(id) ?? getBroadcastChannels()[0];
    }
    return derivedChannels[0] ?? getBroadcastChannels()[0];
  }, [derivedChannels, id]);

  const channelName = channel?.name ?? 'Featured Table';
  const playerRef = useRef<HTMLDivElement | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const relayRef = useRef<ViewerChannelRelay | null>(null);
  const { state: stingerState, start: startStinger, reset: resetStinger, finish: finishStinger } = useReplayStinger();
  const replayPresentationRef = useRef<ReplayPresentationState>({
    mode: 'LIVE',
    speed: 1,
    metadata: null
  });
  const replayPresentationLastSeenAtRef = useRef(Date.now());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [soundEffectsMuted, setSoundEffectsMuted] = useState(true);
  const playBroadcastSound = useBroadcastSounds(soundEffectsMuted);
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [isCameraTransitioning, setIsCameraTransitioning] = useState(false);
  const [status, setStatus] = useState<BroadcastStatus>(channel?.status ?? 'LIVE');
  const [isStreamRunning, setIsStreamRunning] = useState(channel?.status === 'LIVE');
  const [replayPresentation, setReplayPresentation] = useState<ReplayPresentationState>({
    mode: 'LIVE',
    speed: 1,
    metadata: null
  });
  const [runtimeConfig] = useState<BroadcastRuntimeConfig>(() => getBroadcastRuntimeConfig());
  const activePublication = getBroadcastPublicationByChannelId(channel?.id);
  const tdLogos = useTdBroadcastLogos(activePublication?.broadcastId, activePublication?.tournamentId);
  const publishedStream = getPublishedBroadcastLiveStream(channel?.id);
  const [relayStream, setRelayStream] = useState<MediaStream | null>(null);
  const effectiveStream = relayStream ?? publishedStream;
  const cameraTransitionTimerRef = useRef<number | null>(null);
  const sourceTrackIdRef = useRef('');
  const triggerCameraTransition = useCallback(() => {
    setIsCameraTransitioning(true);
    if (cameraTransitionTimerRef.current !== null) {
      window.clearTimeout(cameraTransitionTimerRef.current);
    }
    cameraTransitionTimerRef.current = window.setTimeout(() => {
      setIsCameraTransitioning(false);
      cameraTransitionTimerRef.current = null;
    }, 500);
  }, []);
  const liveStreamUrl = activePublication?.streamUrl ?? '';
  const streamHasLiveVideoTrack = useMemo(
    () => Boolean(effectiveStream?.getVideoTracks().some((track) => track.readyState === 'live')),
    [effectiveStream]
  );
  const shouldAttemptLiveVideo = streamHasLiveVideoTrack || liveStreamUrl.trim().length > 0;

  const formatPlayerSystemId = (value: string | undefined) => {
    if (!value) return null;
    return `ID ${value.slice(0, 8)}`;
  };

  useEffect(() => {
    if (!channel) return;
    setStatus(channel.status);
    setIsStreamRunning(channel.status === 'LIVE');
  }, [channel]);

  useEffect(() => {
    return subscribeToBroadcastPublications(() => {
      setPublicationVersion((value) => value + 1);
    });
  }, []);

  useEffect(() => {
    const channelKey = channel?.id ?? '';
    resetStinger();
    if (!channelKey) {
      if (relayRef.current) {
        void relayRef.current.stop();
        relayRef.current = null;
      }
      setRelayStream(null);
      return;
    }

    let cancelled = false;
    let receivedStream = false;
    setRelayStream(null);
    const livePresentation: ReplayPresentationState = { mode: 'LIVE', speed: 1, metadata: null };
    replayPresentationRef.current = livePresentation;
    replayPresentationLastSeenAtRef.current = Date.now();
    setReplayPresentation(livePresentation);
    void (async () => {
      try {
        if (relayRef.current) {
          await relayRef.current.stop();
          relayRef.current = null;
        }
        const relay = await createViewerChannelRelay(channelKey, (stream) => {
          if (!cancelled) {
            if (!stream) resetStinger();
            if (stream && !receivedStream) {
              receivedStream = true;
              playBroadcastSound('start');
            }
            setRelayStream(stream);
          }
        }, undefined, () => {
          if (!cancelled) {
            triggerCameraTransition();
            playBroadcastSound('camera');
          }
        }, undefined, (presentation) => {
          if (!cancelled) {
            replayPresentationRef.current = presentation;
            replayPresentationLastSeenAtRef.current = Date.now();
            setReplayPresentation(presentation);
          }
        }, activePublication?.relaySessionId, () => {
          if (!cancelled) {
            startStinger();
            playBroadcastSound('replay');
          }
        }, undefined, () => {
          if (!cancelled && receivedStream) {
            receivedStream = false;
            playBroadcastSound('end');
          }
        });
        if (cancelled) {
          await relay.stop();
          return;
        }
        relayRef.current = relay;
      } catch {
        // relay is best effort; metadata-only fallback remains visible
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [channel?.id, activePublication?.relaySessionId, resetStinger, startStinger, triggerCameraTransition, playBroadcastSound]);

  useEffect(() => {
    return () => {
      const relay = relayRef.current;
      relayRef.current = null;
      if (relay) {
        void relay.stop();
      }
    };
  }, []);

  useEffect(() => {
    const stalePresentationTimer = window.setInterval(() => {
      if (
        replayPresentationRef.current.mode === 'REPLAY' &&
        Date.now() - replayPresentationLastSeenAtRef.current > 15_000
      ) {
        const livePresentation: ReplayPresentationState = { mode: 'LIVE', speed: 1, metadata: null };
        replayPresentationRef.current = livePresentation;
        replayPresentationLastSeenAtRef.current = Date.now();
        setReplayPresentation(livePresentation);
        resetStinger();
      }
    }, 3_000);
    return () => window.clearInterval(stalePresentationTimer);
  }, [resetStinger]);

  useEffect(() => {
    const syncFullscreenState = () => {
      const doc = document as FullscreenDoc;
      const fullscreenElement = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? doc.msFullscreenElement ?? null;
      setIsFullscreen(fullscreenElement === playerRef.current);
    };

    document.addEventListener('fullscreenchange', syncFullscreenState);
    document.addEventListener('webkitfullscreenchange', syncFullscreenState as EventListener);
    document.addEventListener('MSFullscreenChange', syncFullscreenState as EventListener);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreenState);
      document.removeEventListener('webkitfullscreenchange', syncFullscreenState as EventListener);
      document.removeEventListener('MSFullscreenChange', syncFullscreenState as EventListener);
    };
  }, []);

  useEffect(() => {
    setIsVideoReady(false);
  }, [channel?.id, liveStreamUrl, streamHasLiveVideoTrack]);

  useEffect(() => {
    const video = liveVideoRef.current;
    if (!video || !shouldAttemptLiveVideo) {
      if (video) {
        video.pause();
        video.srcObject = null;
        video.removeAttribute('src');
      }
      return;
    }
    video.muted = true;
    video.playsInline = true;
    if (effectiveStream) {
      if (video.srcObject !== effectiveStream) {
        video.removeAttribute('src');
        video.srcObject = effectiveStream;
      }
      void video.play().catch(() => setIsVideoReady(false));
      return;
    }
    if (video.src !== liveStreamUrl) {
      video.srcObject = null;
      video.src = liveStreamUrl;
      video.load();
    }
    void video.play().catch(() => setIsVideoReady(false));
  }, [effectiveStream, liveStreamUrl, shouldAttemptLiveVideo]);

  useEffect(() => {
    sourceTrackIdRef.current = '';
  }, [channel?.id]);

  useEffect(() => {
    const nextTrackId = effectiveStream?.getVideoTracks()[0]?.id ?? '';
    const previousTrackId = sourceTrackIdRef.current;
    sourceTrackIdRef.current = nextTrackId;
    if (nextTrackId && previousTrackId && nextTrackId !== previousTrackId) {
      triggerCameraTransition();
    }
  }, [effectiveStream, triggerCameraTransition]);

  useEffect(() => () => {
    if (cameraTransitionTimerRef.current !== null) {
      window.clearTimeout(cameraTransitionTimerRef.current);
    }
  }, []);

  const toggleFullscreen = async () => {
    const doc = document as FullscreenDoc;
    const player = playerRef.current as FullscreenElement | null;
    if (!player) return;

    const fullscreenElement = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? doc.msFullscreenElement ?? null;
    if (fullscreenElement === player) {
      if (doc.exitFullscreen) {
        await doc.exitFullscreen();
        return;
      }
      if (doc.webkitExitFullscreen) {
        await doc.webkitExitFullscreen();
        return;
      }
      if (doc.msExitFullscreen) {
        await doc.msExitFullscreen();
      }
      return;
    }

    if (player.requestFullscreen) {
      await player.requestFullscreen();
      return;
    }
    if (player.webkitRequestFullscreen) {
      await player.webkitRequestFullscreen();
      return;
    }
    if (player.msRequestFullscreen) {
      await player.msRequestFullscreen();
    }
  };

  const effectiveStatus: BroadcastStatus = isStreamRunning ? 'LIVE' : status;
  const replayPlayers = replayPresentation.mode === 'REPLAY' ? replayPresentation.metadata?.players : null;
  const displayedPlayers = replayPlayers ?? channel?.players;
  const statusLabel = replayPresentation.mode === 'REPLAY'
    ? `INSTANT REPLAY${replayPresentation.speed === 0.5 ? ' · 0.5×' : ''}`
    : effectiveStatus;
  const statusClass = replayPresentation.mode === 'REPLAY'
    ? 'is-replay'
    : effectiveStatus === 'UP_NEXT'
      ? 'is-up-next'
      : effectiveStatus === 'STANDBY'
        ? 'is-standby'
        : 'is-live';

  return (
    <div className="broadcast-layout">
      <main className="broadcast-main">
        <header className="broadcast-head">
          <div>
            <h1>{channelName}</h1>
          </div>
          <Link className="guide-link" to="/tv-guide">Back to TV Guide</Link>
        </header>

        <section className="broadcast-player">
          <div className={`player-surface ${tdLogos?.bottom_right_path ? 'player-surface--td-bottom-logo' : ''}`} ref={playerRef}>
            <ReplayStinger state={stingerState} onFinish={finishStinger} />
            {shouldAttemptLiveVideo ? (
              <video
                ref={liveVideoRef}
                className={`broadcast-live-video ${isVideoReady ? 'is-ready' : ''} ${isCameraTransitioning ? 'is-transitioning' : ''}`}
                autoPlay
                muted
                playsInline
                controls={false}
                onLoadedData={() => setIsVideoReady(true)}
                onCanPlay={() => setIsVideoReady(true)}
                onPlaying={() => setIsVideoReady(true)}
                onError={() => setIsVideoReady(false)}
              />
            ) : null}
            <TdBroadcastLogos logos={tdLogos} />
            <div className="player-topbar">
              <div className="stream-meta">
                <span className={`player-live ${statusClass}`} aria-live="polite">
                  {replayPresentation.mode === 'REPLAY' ? (
                    <><Rewind size={13} aria-hidden="true" /> {statusLabel}</>
                  ) : statusLabel}
                </span>
                <span className="stream-label">{channel?.now ?? 'Live tournament stream'}</span>
              </div>
              <button type="button" className="fullscreen-btn" onClick={toggleFullscreen}>
                {isFullscreen ? 'Exit Full Screen' : 'Full Screen'}
              </button>
              <button type="button" className="fullscreen-btn" onClick={() => setSoundEffectsMuted((muted) => !muted)}>
                {soundEffectsMuted ? 'Enable sound effects' : 'Mute sound effects'}
              </button>
            </div>

            <div className="player-center">
              <div className="table-panel-mini">
                <span className="table-tag">
                  {replayPresentation.mode === 'REPLAY' && replayPresentation.metadata?.round
                    ? `Round ${replayPresentation.metadata.round}`
                    : replayPresentation.mode === 'REPLAY' && replayPresentation.metadata?.stage
                      ? replayPresentation.metadata.stage
                      : channel?.round ?? 'Table'}
                </span>
                {runtimeConfig.raceTrackingEnabled ? (
                  <div className="score-players">
                    <div className="player-summary">
                      <span className="player-name">{displayedPlayers?.[0]?.name ?? 'Player 1'}</span>
                      <span className="score-value">{displayedPlayers?.[0]?.score ?? 0}</span>
                    </div>
                    <span className="score-divider">:</span>
                    <div className="player-summary opponent">
                      <span className="score-value">{displayedPlayers?.[1]?.score ?? 0}</span>
                      <span className="player-name">{displayedPlayers?.[1]?.name ?? 'Player 2'}</span>
                    </div>
                  </div>
                ) : (
                  <div className="player-id-stack">
                    <div className="player-id-line">
                      <strong>{displayedPlayers?.[0]?.name ?? 'Player 1'}</strong>
                      {formatPlayerSystemId(displayedPlayers?.[0]?.id) && (
                        <small>{formatPlayerSystemId(displayedPlayers?.[0]?.id)}</small>
                      )}
                    </div>
                    <div className="player-id-line">
                      <strong>{displayedPlayers?.[1]?.name ?? 'Player 2'}</strong>
                      {formatPlayerSystemId(displayedPlayers?.[1]?.id) && (
                        <small>{formatPlayerSystemId(displayedPlayers?.[1]?.id)}</small>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {runtimeConfig.raceTrackingEnabled ? (
              <div className="player-scorebar">
                <strong>{displayedPlayers?.[0]?.name ?? 'Player 1'}</strong>
                <span className="score">{displayedPlayers?.[0]?.score ?? 0}</span>
                <span className="divider">-</span>
                <span className="score">{displayedPlayers?.[1]?.score ?? 0}</span>
                <strong>{displayedPlayers?.[1]?.name ?? 'Player 2'}</strong>
              </div>
            ) : (
              <div className="player-id-bar">
                Race tracking off. Overlay shows player names and linked IDs only.
              </div>
            )}
          </div>
        </section>


        <section className="broadcast-meta">
          <div className="meta-card">
            <h3>Now Playing</h3>
            <p>{channel?.now ?? 'Live tournament'} • {channel?.round ?? 'Live'} • {channel?.format ?? 'Tournament'}</p>
          </div>
          <div className="meta-card">
            <h3>Up Next</h3>
            <p>{channel?.next ?? 'Next match'}</p>
          </div>
        </section>
      </main>

      <aside className="broadcast-ad">
        <div className="ad-label">Brought to you by</div>
        <h2>Promethean Games</h2>
        <p>Play. Learn. Connect.</p>
      </aside>
    </div>
  );
}
