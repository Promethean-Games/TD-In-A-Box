import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CalendarDays, Maximize, Pause, Play, Radio, Trophy, Volume2, VolumeX } from 'lucide-react';
import {
  deriveBroadcastChannelsFromTournaments,
  getBroadcastOverlayFrames,
  getBroadcastPublicationByChannelId,
  getPublishedBroadcastLiveStream,
  subscribeToBroadcastPublications,
  getTdtvLobbySlides,
  TDTV_LOOP_CHANNEL_ID,
  type BroadcastOverlayFrame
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
import { resolvePortalTarget } from '@/lib/portal';
import { getPublicAssetPath } from '@/lib/appPaths';
import { useBroadcastSounds } from '@/lib/broadcastSounds';
import { useVideoReadiness } from '@/lib/videoReadiness';
import { useReportViewerPresence } from '@/lib/viewerPresence';
import { isCompletedTdtvChannel, loadLobbyConfiguration } from '@/lib/tdtvLobby';
import { isSupabaseConfigured } from '@/lib/supabase';
import { getTdtvBroadcastByChannelId } from '@/lib/broadcastDirectory';
import type { TdtvLoopSlide } from '@/lib/broadcast';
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

export function ViewerMatchOverlay({ frame, status }: { frame: BroadcastOverlayFrame | null; status?: ReactNode }) {
  const matchup = frame?.kind === 'RACE' ? frame : {
    id: 'matchup-pending',
    kind: 'RACE' as const,
    label: 'Matchup',
    title: '',
    subtitle: '',
    durationSeconds: 0,
    showScores: false
  };
  return (
    <div className="player-overlay player-overlay--compact player-overlay--race">
      <BroadcastLowerThird frame={matchup} status={status} />
    </div>
  );
}

export function ViewerEndedScreen() {
  return <img className="viewer-ended-image" src={getPublicAssetPath('images/stream-ended.gif')} alt="This stream has ended" />;
}

export default function TdtvViewer() {
  const { channelId } = useParams<{ channelId?: string }>();
  const navigate = useNavigate();
  const { tournaments } = useTournamentStore();
  const [, setPublicationVersion] = useState(0);
  const isPlayerPortal = resolvePortalTarget(window.location.hostname, import.meta.env.VITE_PORTAL_TARGET) === 'players';
  const isPublicTdtvSite = isPlayerPortal || isStandaloneTdtvSite(
    window.location.hostname,
    import.meta.env.VITE_TDTV_PUBLIC_BUILD === 'true'
  );
  const channels = deriveBroadcastChannelsFromTournaments(tournaments, isPublicTdtvSite);
  const [configuredLobbySlides, setConfiguredLobbySlides] = useState<TdtvLoopSlide[] | null>(null);
  const [lobbyError, setLobbyError] = useState('');
  const [completionResult, setCompletionResult] = useState<{ key: string; completed: boolean } | null>(null);
  const [completionError, setCompletionError] = useState('');
  const lobbySlides = useMemo(
    () => configuredLobbySlides ?? getTdtvLobbySlides(isPublicTdtvSite ? [] : tournaments),
    [configuredLobbySlides, isPublicTdtvSite, tournaments]
  );
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [lobbySlideIndex, setLobbySlideIndex] = useState(0);
  const playerRef = useRef<HTMLDivElement | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const relayRef = useRef<ViewerChannelRelay | null>(null);
  const replayLastSeenAtRef = useRef(0);
  const { state: stingerState, start: startStinger, reset: resetStinger, finish: finishStinger } = useReplayStinger();
  const [replayState, setReplayState] = useState<{ channelId: string; sessionId: string | undefined; mode: 'LIVE' | 'REPLAY' }>({
    channelId: '', sessionId: undefined, mode: 'LIVE'
  });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const { isVideoReady, readiness } = useVideoReadiness();
  const [isVideoPaused, setIsVideoPaused] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const playBroadcastSound = useBroadcastSounds(isMuted);
  const endedSoundSessionRef = useRef('');
  const previousBroadcastRef = useRef<{ route: string | undefined; session: string; live: boolean } | null>(null);
  const [relayStream, setRelayStream] = useState<MediaStream | null>(null);
  const [relayError, setRelayError] = useState<string | null>(null);
  const [relayNotice, setRelayNotice] = useState<string | null>(null);
  const [relayOverlay, setRelayOverlay] = useState<{ channelId: string; sessionId: string | undefined; frame: BroadcastOverlayFrame | null } | null>(null);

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
  const directoryEntry = getTdtvBroadcastByChannelId(activeChannel.id);
  const completionKey = `${activeChannel.id}:${directoryEntry?.broadcastId ?? ''}:${directoryEntry?.status ?? ''}:${directoryEntry?.updatedAt ?? ''}`;
  const isCompletedChannel = !isLobbyChannel && completionResult?.key === completionKey && completionResult.completed;
  useEffect(() => {
    if (!channelId && activePublication?.status === 'LIVE') {
      navigate(`/tdtv/channel/${activeChannel.id}`, { replace: true });
    }
  }, [activeChannel.id, activePublication?.status, channelId, navigate]);
  useReportViewerPresence(
    activePublication?.broadcastId,
    activePublication?.relaySessionId,
    !isLobbyChannel && activePublication?.status === 'LIVE' && isVideoReady && !isVideoPaused
  );
  const playEndSound = useCallback((session: string) => {
    if (!session || endedSoundSessionRef.current === session) return;
    endedSoundSessionRef.current = session;
    playBroadcastSound('end');
  }, [playBroadcastSound]);
  useEffect(() => {
    const previous = previousBroadcastRef.current;
    const session = activePublication?.relaySessionId ?? '';
    const live = activePublication?.status === 'LIVE';
    if (previous?.live && previous.route === channelId &&
      (!live || previous.session !== session)) {
      playEndSound(previous.session);
    }
    previousBroadcastRef.current = { route: channelId, session, live };
  }, [activePublication?.relaySessionId, activePublication?.status, channelId, playEndSound]);
  const tdLogos = useTdBroadcastLogos(
    isLobbyChannel ? undefined : activePublication?.broadcastId,
    isLobbyChannel ? undefined : activePublication?.tournamentId
  );
  const activeTournament = tournaments.find((tournament) =>
    tournament.id === (activePublication?.tournamentId ?? activeChannel.id)
  );
  const isChatLive = Boolean(
    !isLobbyChannel &&
    activePublication?.broadcastId &&
    activePublication.status === 'LIVE' &&
    activeTournament?.status !== 'COMPLETED'
  );
  const overlayFrames = useMemo(
    () => (isLobbyChannel ? [] : getBroadcastOverlayFrames(activePublication)),
    [activePublication, isLobbyChannel]
  );
  const activeOverlay = relayOverlay?.channelId === activeChannel.id && relayOverlay.sessionId === activePublication?.relaySessionId
    ? relayOverlay.frame
    : isPublicTdtvSite ? null : overlayFrames[0] ?? null;
  const publishedStream = getPublishedBroadcastLiveStream(activeChannel.id);
  const effectiveStream = relayStream ?? publishedStream;
  const isReplay = replayState.channelId === activeChannel.id &&
    replayState.sessionId === activePublication?.relaySessionId && replayState.mode === 'REPLAY';
  const liveStreamUrl = isLobbyChannel ? '' : (activePublication?.streamUrl ?? '');
  const streamHasLiveVideoTrack = useMemo(
    () => Boolean(effectiveStream?.getVideoTracks().some((track) => track.readyState === 'live')),
    [effectiveStream]
  );
  const shouldAttemptLiveVideo = !isLobbyChannel && !isCompletedChannel && (streamHasLiveVideoTrack || liveStreamUrl.trim().length > 0);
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
    if (isLobbyChannel || directoryEntry?.status !== 'ENDED') {
      setCompletionResult(null);
      setCompletionError('');
      return;
    }
    let active = true;
    const refresh = () => {
      void isCompletedTdtvChannel(activeChannel.id).then((completed) => {
        if (active) {
          setCompletionResult({ key: completionKey, completed });
          setCompletionError('');
        }
      }).catch((error: unknown) => {
        console.error('Unable to check TDTV tournament completion.', error);
        if (active) setCompletionError('Unable to check whether this tournament has finished.');
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, [activeChannel.id, completionKey, directoryEntry?.status, isLobbyChannel]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let active = true;
    const refresh = () => {
      void loadLobbyConfiguration().then((config) => {
        if (active) {
          setConfiguredLobbySlides(config.slides);
          setLobbyError('');
        }
      }).catch((error: unknown) => {
        console.error('Unable to refresh TDTV lobby slides.', error);
        if (active) setLobbyError('Lobby messages could not be refreshed.');
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => { active = false; window.clearInterval(timer); };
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
    if (!channelKey || isLobbyChannel || isCompletedChannel || directoryEntry?.status === 'ENDED') {
      if (relayRef.current) {
        void relayRef.current.stop();
        relayRef.current = null;
      }
      setRelayStream(null);
      setRelayOverlay(null);
      return;
    }

    let cancelled = false;
    let receivedStream = false;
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
              if (!receivedStream) {
                receivedStream = true;
                endedSoundSessionRef.current = '';
                playBroadcastSound('start');
              }
              setRelayError(null);
              setRelayNotice(null);
            }
          }
        }, (message) => {
          if (!cancelled) setRelayError(message);
        }, () => {
          if (!cancelled) {
            playBroadcastSound('camera');
          }
        }, (message) => {
          if (!cancelled) setRelayNotice(message);
        }, (presentation) => {
          if (!cancelled) {
            updatePresentation(presentation);
          }
        }, relaySessionId, () => {
          if (!cancelled) {
            startStinger();
            playBroadcastSound('replay');
          }
        }, (frame) => {
          if (!cancelled) setRelayOverlay({ channelId: channelKey, sessionId: relaySessionId, frame });
        }, () => {
          if (!cancelled && receivedStream) {
            receivedStream = false;
            playEndSound(relaySessionId ?? '');
          }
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
  }, [activeChannel.id, activePublication?.relaySessionId, directoryEntry?.status, isLobbyChannel, isCompletedChannel, resetStinger, startStinger, playBroadcastSound, playEndSound]);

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
    if (isLobbyChannel) setSelectedIndex(0);
    else if (index >= 0) setSelectedIndex(index + 1);
  }, [activeChannel.id, isLobbyChannel, schedule]);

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
    setIsVideoPaused(false);
    readiness.unavailable();
  }, [activeChannel.id, readiness]);

  useEffect(() => {
    readiness.unavailable();
  }, [activeChannel.id, activePublication?.relaySessionId, liveStreamUrl, streamHasLiveVideoTrack, readiness]);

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
    let active = true;
    if (effectiveStream) {
      if (video.srcObject !== effectiveStream) {
        video.removeAttribute('src');
        video.srcObject = effectiveStream;
      }
      void video.play().catch((error) => {
        if (!active) return;
        readiness.unavailable();
        setRelayError(error instanceof Error ? `Browser playback failed: ${error.message}` : 'Browser could not start live video playback.');
      });
      return () => { active = false; };
    }
    if (video.src !== liveStreamUrl) {
      video.srcObject = null;
      video.src = liveStreamUrl;
      video.load();
    }
    void video.play().catch((error) => {
      if (!active) return;
      readiness.unavailable();
      setRelayError(error instanceof Error ? `Browser playback failed: ${error.message}` : 'Browser could not start live video playback.');
    });
    return () => { active = false; };
  }, [effectiveStream, isMuted, isLobbyChannel, liveStreamUrl, shouldAttemptLiveVideo, readiness]);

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
    if (event.key === 'Enter' && event.target !== event.currentTarget) return;
    const channelIds = [TDTV_LOOP_CHANNEL_ID, ...schedule.map((entry) => entry.channel.id)];
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = Math.min(selectedIndex + 1, channelIds.length - 1);
      setSelectedIndex(next);
      navigate(`/tdtv/channel/${channelIds[next]}`);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const next = Math.max(selectedIndex - 1, 0);
      setSelectedIndex(next);
      navigate(`/tdtv/channel/${channelIds[next]}`);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = channelIds[selectedIndex];
      if (target) navigate(`/tdtv/channel/${target}`);
    }
  };

  return (
    <div className="tdtv-viewer-page" tabIndex={0} onKeyDown={handleRemoteKeys}>
      <header className="viewer-header">
        <div className="viewer-brand-lockup">
          <img className="viewer-header-logo viewer-header-logo--tdtv" src={getPublicAssetPath('images/tdtv-header-logo.png')} alt="TDTV" />
          <span>Live Billiards Tournaments</span>
        </div>
        {isPlayerPortal && <Link className="viewer-account-link" to="/">Player dashboard</Link>}
        <img className="viewer-header-logo viewer-header-logo--promethean" src={getPublicAssetPath('images/promethean-header-logo.png')} alt="Promethean Games" />
      </header>

      <div className="viewer-layout">
        <main className="viewer-main">
          <section className={`viewer-player ${tdLogos?.bottom_right_path ? 'viewer-player--td-bottom-logo' : ''}`} ref={playerRef}>
            {!isCompletedChannel && <ReplayStinger state={stingerState} onFinish={finishStinger} />}
            {isCompletedChannel && <ViewerEndedScreen />}
            {shouldAttemptLiveVideo ? (
              <video
                ref={liveVideoRef}
                className={`viewer-live-video ${isVideoReady ? 'is-ready' : ''}`}
                autoPlay
                muted={isMuted}
                playsInline
                controls={false}
                onLoadedData={readiness.playing}
                onCanPlay={readiness.playing}
                onPlaying={() => {
                  readiness.playing();
                  setIsVideoPaused(false);
                  setRelayError(null);
                }}
                onWaiting={readiness.waiting}
                onPause={() => setIsVideoPaused(true)}
                onError={() => {
                  readiness.unavailable();
                  setRelayError('The selected channel source could not be played.');
                }}
              />
            ) : null}
            {!isCompletedChannel && <BroadcastPlatformLogos />}
            {!isCompletedChannel && <TdBroadcastLogos logos={tdLogos} />}
            <div className="player-head">
              <button type="button" className="fullscreen-btn" onClick={toggleFullscreen} aria-label="Toggle fullscreen">
                <Maximize size={20} />
              </button>
            </div>
            {!isLobbyChannel && !isCompletedChannel && (!isVideoReady || directoryEntry?.status === 'ENDED') ? (
              <div className="viewer-feed-status" role="status" aria-live="polite">
                <strong>
                  {completionError ? 'Tournament status unavailable' : relayError
                    ? 'Live feed connection failed'
                    : relayNotice
                      ? 'Using fallback network configuration'
                      : 'Waiting for live video'}
                </strong>
                <span>
                  {completionError || (relayError ??
                    relayNotice ??
                    (activePublication?.status === 'LIVE'
                      ? 'The channel is live; establishing the video connection.'
                      : 'No live video is available on this channel right now.'))}
                </span>
              </div>
            ) : null}
            {isCompletedChannel ? null : isLobbyChannel ? (
              <div className="player-overlay player-overlay--compact">
                <TdtvPlaybackPill isLobbyChannel isVideoReady={isVideoReady} isReplay={isReplay} />
                <h1>{activeLobbySlide?.title ?? activeChannel.now}</h1>
                <p>{activeLobbySlide?.body ?? 'TDTV network programming loop.'}</p>
                {lobbyError && <p role="status">{lobbyError}</p>}
              </div>
            ) : <ViewerMatchOverlay frame={activeOverlay} status={<TdtvPlaybackPill isLobbyChannel={false} isVideoReady={isVideoReady} isReplay={isReplay} />} />}
            {!isCompletedChannel && <div className="player-controls">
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
            </div>}
          </section>
          <TdtvChat
            key={activePublication?.broadcastId ?? 'inactive'}
            tournamentId={isLobbyChannel ? null : activePublication?.broadcastId ?? null}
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
            <button
              type="button"
              className={`schedule-item schedule-item--live ${isLobbyChannel ? 'active' : ''}`}
              aria-pressed={isLobbyChannel}
              onClick={() => navigate(`/tdtv/channel/${TDTV_LOOP_CHANNEL_ID}`)}
            >
              <span className="schedule-item-icon is-live"><Radio size={22} /></span>
              <span className="schedule-item-copy"><strong>Channel 00 - TDTV Lobby</strong><span>Always-on lobby</span></span>
              <span className="schedule-live-badge">LIVE</span>
            </button>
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
                    setSelectedIndex(index + 1);
                    navigate(`/tdtv/channel/${entry.channel.id}`);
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
