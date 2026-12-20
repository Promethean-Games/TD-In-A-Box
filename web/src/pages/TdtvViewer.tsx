import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { CalendarDays, Maximize, Pause, Play, Radio, Trophy, Volume2, VolumeX } from 'lucide-react';
import {
  deriveBroadcastChannelsFromTournaments,
  getBroadcastOverlayFrames,
  getBroadcastPublicationByChannelId,
  getPublishedBroadcastLiveStream,
  subscribeToBroadcastPublications,
  getTdtvLobbySlides,
  TDTV_LOOP_CHANNEL_ID
} from '@/lib/broadcast';
import { createViewerChannelRelay, type ReplayPresentationState, type ViewerChannelRelay } from '@/lib/liveRelay';
import BroadcastLowerThird from '@/components/BroadcastLowerThird';
import BroadcastPlatformLogos from '@/components/BroadcastPlatformLogos';
import TdBroadcastLogos from '@/components/TdBroadcastLogos';
import { useTdBroadcastLogos } from '@/lib/useTdBroadcastLogos';
import TdtvChat from '@/components/TdtvChat';
import TdtvBracket from '@/components/TdtvBracket';
import { TdtvPlaybackControlLabel, TdtvPlaybackPill } from '@/components/TdtvPlaybackStatus';
import { ReplayStinger, useReplayStinger } from '@/components/ReplayStinger';
import { useTournamentStore } from '@/store/tournamentStore';
import { isStandaloneTdtvSite } from '@/lib/tdtvDomain';
import './TdtvViewer.css';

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

export default function TdtvViewer() {
  const { channelId } = useParams<{ channelId?: string }>();
  const navigate = useNavigate();
  const { tournaments } = useTournamentStore();
  const [, setPublicationVersion] = useState(0);
  const isPublicTdtvSite = isStandaloneTdtvSite(
    window.location.hostname,
    import.meta.env.VITE_TDTV_PUBLIC_BUILD === 'true'
  );
  const channels = deriveBroadcastChannelsFromTournaments(tournaments, isPublicTdtvSite);
  const lobbySlides = useMemo(
    () => getTdtvLobbySlides(isPublicTdtvSite ? [] : tournaments),
    [isPublicTdtvSite, tournaments]
  );
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [lobbySlideIndex, setLobbySlideIndex] = useState(0);
  const [overlayIndex, setOverlayIndex] = useState(0);
  const playerRef = useRef<HTMLDivElement | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const relayRef = useRef<ViewerChannelRelay | null>(null);
  const replayLastSeenAtRef = useRef(0);
  const { state: stingerState, start: startStinger, reset: resetStinger, finish: finishStinger } = useReplayStinger();
  const [replayState, setReplayState] = useState<{ channelId: string; sessionId: string | undefined; mode: 'LIVE' | 'REPLAY' }>({
    channelId: '', sessionId: undefined, mode: 'LIVE'
  });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [isVideoPaused, setIsVideoPaused] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [relayStream, setRelayStream] = useState<MediaStream | null>(null);
  const [relayError, setRelayError] = useState<string | null>(null);
  const [relayNotice, setRelayNotice] = useState<string | null>(null);
  const [isCameraTransitioning, setIsCameraTransitioning] = useState(false);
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

  const schedule = useMemo(() => channels
    .filter((channel) => channel.id !== TDTV_LOOP_CHANNEL_ID)
    .map((channel) => {
      const publication = getBroadcastPublicationByChannelId(channel.id, isPublicTdtvSite);
      const tournament = tournaments.find((entry) =>
        entry.id === (publication?.tournamentId ?? channel.id)
      );
      return {
        channel,
        status: publication?.status ?? channel.status,
        date: publication?.scheduledStart ?? tournament?.date ?? null
      };
    })
    .filter((entry) => entry.status === 'LIVE' || entry.status === 'UP_NEXT' || entry.status === 'STANDBY')
    .sort((left, right) => {
      const statusRank = (status: string) => status === 'LIVE' ? 0 : status === 'UP_NEXT' ? 1 : 2;
      const byStatus = statusRank(left.status) - statusRank(right.status);
      if (byStatus !== 0) return byStatus;
      const leftDate = left.date ? new Date(left.date).getTime() : Number.MAX_SAFE_INTEGER;
      const rightDate = right.date ? new Date(right.date).getTime() : Number.MAX_SAFE_INTEGER;
      return leftDate - rightDate;
    }), [channels, tournaments, isPublicTdtvSite]);

  const activeChannel = useMemo(() => {
    const activePublicationChannel = channels.find((channel) =>
      channel.id !== TDTV_LOOP_CHANNEL_ID &&
      getBroadcastPublicationByChannelId(channel.id, isPublicTdtvSite)?.status === 'LIVE'
    );
    const fallback = channelId
      ? channels.find((channel) => channel.id === channelId) ?? null
      : activePublicationChannel ?? schedule[0]?.channel ?? channels[0] ?? null;

    return {
      id: channelId ?? fallback?.id ?? 'empty',
      name: fallback?.name ?? (channelId ? 'TDTV Channel' : 'Featured table'),
      venue: fallback?.venue ?? 'Venue pending',
      location: fallback?.location ?? 'Location pending',
      now: fallback?.now ?? 'No live stream selected',
      next: fallback?.next ?? 'Awaiting match assignment',
      format: fallback?.format ?? 'Tournament',
      round: fallback?.round ?? 'Live',
      watching: fallback?.watching ?? 0,
      route: fallback?.route ?? '/tournaments',
      players: fallback?.players ?? [
        { id: 'player-1', name: 'Player 1', score: 0 },
        { id: 'player-2', name: 'Player 2', score: 0 }
      ]
    };
  }, [channelId, schedule, channels, isPublicTdtvSite]);
  const isLobbyChannel = activeChannel.id === TDTV_LOOP_CHANNEL_ID;
  const activeLobbySlide = lobbySlides[lobbySlideIndex % Math.max(1, lobbySlides.length)] ?? null;
  const activePublication = getBroadcastPublicationByChannelId(activeChannel.id, isPublicTdtvSite);
  const tdLogos = useTdBroadcastLogos(
    isLobbyChannel ? undefined : activePublication?.broadcastId,
    isLobbyChannel ? undefined : activePublication?.tournamentId
  );
  const activeTournament = tournaments.find((tournament) =>
    tournament.id === (activePublication?.tournamentId ?? activeChannel.id)
  ) ?? null;
  const isChatLive = Boolean(
    !isLobbyChannel &&
    activePublication?.tournamentId &&
    activePublication.status === 'LIVE' &&
    activeTournament?.status !== 'COMPLETED'
  );
  const overlayFrames = useMemo(
    () => (isLobbyChannel ? [] : getBroadcastOverlayFrames(activePublication)),
    [activePublication, isLobbyChannel]
  );
  const activeOverlay = overlayFrames[overlayIndex % Math.max(1, overlayFrames.length)] ?? null;
  const publishedStream = getPublishedBroadcastLiveStream(activeChannel.id);
  const effectiveStream = relayStream ?? publishedStream;
  const isReplay = replayState.channelId === activeChannel.id &&
    replayState.sessionId === activePublication?.relaySessionId && replayState.mode === 'REPLAY';
  const liveStreamUrl = isLobbyChannel ? '' : (activePublication?.streamUrl ?? '');
  const streamHasLiveVideoTrack = useMemo(
    () => Boolean(effectiveStream?.getVideoTracks().some((track) => track.readyState === 'live')),
    [effectiveStream]
  );
  const shouldAttemptLiveVideo = !isLobbyChannel && (streamHasLiveVideoTrack || liveStreamUrl.trim().length > 0);
  const formatScheduleDate = (date: string | null, fallback: string) => {
    if (!date) return fallback;
    const parsedDate = new Date(date);
    if (Number.isNaN(parsedDate.getTime())) return fallback;
    return parsedDate.toLocaleString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  };

  useEffect(() => {
    return subscribeToBroadcastPublications(() => {
      setPublicationVersion((value) => value + 1);
    });
  }, []);

  useEffect(() => {
    const channelKey = activeChannel.id;
    const relaySessionId = activePublication?.relaySessionId;
    const updatePresentation = (presentation: ReplayPresentationState) => {
      replayLastSeenAtRef.current = Date.now();
      setReplayState({ channelId: channelKey, sessionId: relaySessionId, mode: presentation.mode });
    };
    resetStinger();
    updatePresentation({ mode: 'LIVE', speed: 1, metadata: null });
    if (!channelKey || isLobbyChannel) {
      if (relayRef.current) {
        void relayRef.current.stop();
        relayRef.current = null;
      }
      setRelayStream(null);
      return;
    }

    let cancelled = false;
    let retryTimer: number | null = null;
    setRelayStream(null);
    setRelayError(null);
    setRelayNotice(null);
    if (relayRef.current) {
      const previousRelay = relayRef.current;
      relayRef.current = null;
      void previousRelay.stop();
    }

    const connectRelay = async () => {
      try {
        const relay = await createViewerChannelRelay(channelKey, (stream) => {
          if (!cancelled) {
            if (!stream) resetStinger();
            setRelayStream(stream);
            if (stream) {
              setRelayError(null);
              setRelayNotice(null);
            }
          }
        }, (message) => {
          if (!cancelled) setRelayError(message);
        }, triggerCameraTransition, (message) => {
          if (!cancelled) setRelayNotice(message);
        }, (presentation) => {
          if (!cancelled) {
            updatePresentation(presentation);
          }
        }, relaySessionId, () => {
          if (!cancelled) startStinger();
        });
        if (cancelled) {
          await relay.stop();
          return;
        }
        relayRef.current = relay;
      } catch (error) {
        if (cancelled) return;
        setRelayError(error instanceof Error ? error.message : 'Unable to connect to the TDTV live relay.');
        retryTimer = window.setTimeout(() => {
          void connectRelay();
        }, 3000);
      }
    };

    void connectRelay();

    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      if (relayRef.current?.channelId === channelKey) {
        const relay = relayRef.current;
        relayRef.current = null;
        void relay.stop();
      }
    };
  }, [activeChannel.id, activePublication?.relaySessionId, isLobbyChannel, resetStinger, startStinger, triggerCameraTransition]);

  useEffect(() => {
    if (!isReplay) return;
    const timer = window.setInterval(() => {
      if (Date.now() - replayLastSeenAtRef.current > 15_000) {
        setReplayState((current) => ({ ...current, mode: 'LIVE' }));
        resetStinger();
      }
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [isReplay, resetStinger]);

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
    const index = schedule.findIndex((entry) => entry.channel.id === activeChannel.id);
    if (index >= 0) setSelectedIndex(index);
  }, [activeChannel.id, schedule]);

  useEffect(() => {
    if (!isLobbyChannel || lobbySlides.length === 0) return;
    const timer = window.setInterval(() => {
      setLobbySlideIndex((current) => (current + 1) % lobbySlides.length);
    }, 15000);
    return () => {
      window.clearInterval(timer);
    };
  }, [isLobbyChannel, lobbySlides.length]);

  useEffect(() => {
    setOverlayIndex(0);
  }, [activeChannel.id, activePublication?.updatedAt, overlayFrames.length]);

  useEffect(() => {
    setIsVideoPaused(false);
    setIsVideoReady(false);
  }, [activeChannel.id]);

  useEffect(() => {
    if (isLobbyChannel || overlayFrames.length <= 1) return;
    const durationMs = Math.max(1, activeOverlay?.durationSeconds ?? 8) * 1000;
    const timer = window.setTimeout(() => {
      setOverlayIndex((current) => (current + 1) % overlayFrames.length);
    }, durationMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [activeOverlay?.durationSeconds, activeOverlay?.id, isLobbyChannel, overlayFrames.length]);

  useEffect(() => {
    setIsVideoReady(false);
    sourceTrackIdRef.current = '';
  }, [activeChannel.id, liveStreamUrl, streamHasLiveVideoTrack]);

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

  useEffect(() => {
    const video = liveVideoRef.current;
    if (!video || !shouldAttemptLiveVideo || isLobbyChannel) {
      if (video) {
        video.pause();
        video.srcObject = null;
        video.removeAttribute('src');
      }
      return;
    }
    video.muted = isMuted;
    video.playsInline = true;
    if (effectiveStream) {
      if (video.srcObject !== effectiveStream) {
        video.removeAttribute('src');
        video.srcObject = effectiveStream;
      }
      void video.play().catch((error) => {
        setIsVideoReady(false);
        setRelayError(error instanceof Error ? `Browser playback failed: ${error.message}` : 'Browser could not start live video playback.');
      });
      return;
    }
    if (video.src !== liveStreamUrl) {
      video.srcObject = null;
      video.src = liveStreamUrl;
      video.load();
    }
    void video.play().catch((error) => {
      setIsVideoReady(false);
      setRelayError(error instanceof Error ? `Browser playback failed: ${error.message}` : 'Browser could not start live video playback.');
    });
  }, [effectiveStream, isMuted, isLobbyChannel, liveStreamUrl, shouldAttemptLiveVideo]);

  useEffect(() => {
    const video = liveVideoRef.current;
    if (!video || !isVideoReady) return;
    if (isVideoPaused) {
      video.pause();
    } else {
      void video.play().catch((error) => {
        setRelayError(error instanceof Error ? `Browser playback failed: ${error.message}` : 'Browser could not resume live video.');
      });
    }
  }, [isVideoPaused, isVideoReady]);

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

  const handleRemoteKeys: React.KeyboardEventHandler<HTMLDivElement> = (event) => {
    if (schedule.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = Math.min(selectedIndex + 1, schedule.length - 1);
      setSelectedIndex(next);
      navigate(`/tv-guide/channel/${schedule[next].channel.id}`);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const next = Math.max(selectedIndex - 1, 0);
      setSelectedIndex(next);
      navigate(`/tv-guide/channel/${schedule[next].channel.id}`);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = schedule[selectedIndex];
      if (target) navigate(`/tv-guide/channel/${target.channel.id}`);
    }
  };

  return (
    <div className="tdtv-viewer-page" tabIndex={0} onKeyDown={handleRemoteKeys}>
      <header className="viewer-header">
        <div className="viewer-brand-lockup">
          <div className="viewer-brand">
            <strong>TDTV</strong>
            <span>Live tournaments • Tournament broadcasts</span>
          </div>
          <div className="viewer-header-title">
            <span>Tournament Director</span>
            <strong>Broadcasting</strong>
          </div>
        </div>
      </header>

      <div className="viewer-layout">
        <main className="viewer-main">
          <section className={`viewer-player ${tdLogos?.bottom_right_path ? 'viewer-player--td-bottom-logo' : ''}`} ref={playerRef}>
            <ReplayStinger state={stingerState} onFinish={finishStinger} />
            {shouldAttemptLiveVideo ? (
              <video
                ref={liveVideoRef}
                className={`viewer-live-video ${isVideoReady ? 'is-ready' : ''} ${isCameraTransitioning ? 'is-transitioning' : ''}`}
                autoPlay
                muted={isMuted}
                playsInline
                controls={false}
                onLoadedData={() => setIsVideoReady(true)}
                onCanPlay={() => setIsVideoReady(true)}
                onPlaying={() => {
                  setIsVideoReady(true);
                  setIsVideoPaused(false);
                  setRelayError(null);
                }}
                onWaiting={() => setIsVideoReady(false)}
                onPause={() => setIsVideoPaused(true)}
                onError={() => {
                  setIsVideoReady(false);
                  setRelayError('The selected channel source could not be played.');
                }}
              />
            ) : null}
            <BroadcastPlatformLogos />
            <TdBroadcastLogos logos={tdLogos} />
            <div className="player-head">
              <TdtvPlaybackPill isLobbyChannel={isLobbyChannel} isVideoReady={isVideoReady} isReplay={isReplay} />
              <button type="button" className="fullscreen-btn" onClick={toggleFullscreen} aria-label="Toggle fullscreen">
                <Maximize size={20} />
              </button>
            </div>
            {!isLobbyChannel && !isVideoReady ? (
              <div className="viewer-feed-status" role="status" aria-live="polite">
                <strong>
                  {relayError
                    ? 'Live feed connection failed'
                    : relayNotice
                      ? 'Using fallback network configuration'
                      : 'Waiting for live video'}
                </strong>
                <span>
                  {relayError ??
                    relayNotice ??
                    (activePublication?.status === 'LIVE'
                      ? 'The channel is live; establishing the video connection.'
                      : 'No live video is available on this channel right now.')}
                </span>
              </div>
            ) : null}
            <div
              className={`player-overlay player-overlay--compact ${
                activeOverlay?.kind === 'RACE' ? 'player-overlay--race' : ''
              }`}
            >
              {isLobbyChannel ? (
                <>
                  <h1>{activeLobbySlide?.title ?? activeChannel.now}</h1>
                  <p>{activeLobbySlide?.body ?? 'TDTV network programming loop.'}</p>
                </>
              ) : activeOverlay?.kind === 'RACE' ? (
                <BroadcastLowerThird frame={activeOverlay} />
              ) : activeOverlay ? (
                <>
                  <h1>{activeOverlay.title}</h1>
                  {activeOverlay.players ? (
                    <div className="overlay-race-players">
                      {activeOverlay.players.map((player, index) => (
                        <div key={`${activeOverlay.id}-${player.id || index}`} className="overlay-race-player">
                          <strong>{player.name}</strong>
                          {activeOverlay.showScores ? <span>{player.score}</span> : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <p>{activeOverlay.subtitle}</p>
                  {activeOverlay.caption ? <small className="overlay-caption">{activeOverlay.caption}</small> : null}
                </>
              ) : (
                <>
                  <h1>{activeChannel.now}</h1>
                  <p>{`${activeChannel.venue} • ${activeChannel.location}`}</p>
                </>
              )}
            </div>
            <div className="player-controls">
              <button
                type="button"
                className="player-control-button"
                onClick={() => setIsVideoPaused((paused) => !paused)}
                aria-label={isVideoPaused ? 'Play live stream' : 'Pause live stream'}
              >
                {isVideoPaused ? <Play size={22} fill="currentColor" /> : <Pause size={22} fill="currentColor" />}
              </button>
              <button
                type="button"
                className="player-control-button"
                onClick={() => setIsMuted((muted) => !muted)}
                aria-label={isMuted ? 'Unmute live stream' : 'Mute live stream'}
              >
                {isMuted ? <VolumeX size={22} /> : <Volume2 size={22} />}
              </button>
              <div className="player-control-track" aria-hidden="true"><span /></div>
              <TdtvPlaybackControlLabel isLobbyChannel={isLobbyChannel} isVideoReady={isVideoReady} isReplay={isReplay} />
              <button
                type="button"
                className="player-control-button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              >
                <Maximize size={22} />
              </button>
            </div>
          </section>
          <TdtvChat
            key={activePublication?.tournamentId ?? 'inactive'}
            tournamentId={activePublication?.tournamentId ?? null}
            isLive={isChatLive}
          />
          <TdtvBracket
            key={activePublication?.broadcastId ?? 'inactive'}
            broadcastId={isLobbyChannel ? null : activePublication?.broadcastId ?? null}
          />
          <section className="viewer-info">
            <div>
              <h2>{activeChannel.name}</h2>
              <p>{activeChannel.venue} • {activeChannel.location}</p>
            </div>
            <span className="viewer-info-next">{activeChannel.next}</span>
          </section>
        </main>

        <aside className="viewer-rail" aria-label="Tournament schedule">
          <div className="rail-title">
            <CalendarDays size={28} />
            <h2>Tournament Schedule</h2>
          </div>
          <div className="schedule-list">
            {schedule.map((entry, index) => {
              const isLive = entry.status === 'LIVE';
              const isActive = entry.channel.id === activeChannel.id;
              return (
                <button
                  key={entry.channel.id}
                  type="button"
                  className={`schedule-item ${isActive ? 'active' : ''} ${isLive ? 'schedule-item--live' : ''}`}
                  aria-pressed={isActive}
                  onClick={() => {
                    setSelectedIndex(index);
                    navigate(`/tv-guide/channel/${entry.channel.id}`);
                  }}
                >
                  <span className={`schedule-item-icon ${isLive ? 'is-live' : ''}`}>
                    {isLive ? <Radio size={22} /> : <CalendarDays size={22} />}
                  </span>
                  <span className="schedule-item-copy">
                    <strong>{entry.channel.name}</strong>
                    <span>{formatScheduleDate(entry.date, entry.channel.next)}</span>
                  </span>
                  {isLive ? <span className="schedule-live-badge">LIVE</span> : null}
                </button>
              );
            })}
            {schedule.length === 0 ? (
              <div className="schedule-empty">
                <Trophy size={30} />
                <strong>No tournaments scheduled</strong>
                <span>Upcoming and live broadcasts will appear here.</span>
              </div>
            ) : null}
          </div>
        </aside>

      </div>
    </div>
  );
}
