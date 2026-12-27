import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CalendarDays, Maximize, Pause, Play, Radio, Trophy, Volume2, VolumeX } from 'lucide-react';
import {
  deriveBroadcastChannelsFromTournaments,
  getBroadcastOverlayFrames,
  getBroadcastPublicationByChannelId,
  getPublishedBroadcastLiveStream,
  isWatchableTdtvChannel,
  subscribeToBroadcastPublications,
  getTdtvLobbySlides,
  TDTV_LOOP_CHANNEL_ID,
  type BroadcastOverlayFrame
} from '@/lib/broadcast';
import { createViewerChannelRelay, type ReplayPresentationState, type ViewerChannelRelay } from '@/lib/liveRelay';
import BroadcastLowerThird from '@/components/BroadcastLowerThird';
import PlayerIntroduction from '@/components/PlayerIntroduction';
import type { PlayerIntroduction as Introduction } from '@/lib/playerIntroduction';
import BroadcastPlatformLogos from '@/components/BroadcastPlatformLogos';
import TdBroadcastLogos from '@/components/TdBroadcastLogos';
import { useTdBroadcastLogos } from '@/lib/useTdBroadcastLogos';
import TdtvChat from '@/components/TdtvChat';
import TdtvBracket from '@/components/TdtvBracket';
import StandaloneViewerScore from '@/components/StandaloneViewerScore';
import { usePublicStandaloneMatch } from '@/lib/usePublicStandaloneMatch';
import { TdtvPlaybackPill } from '@/components/TdtvPlaybackStatus';
import type { ReplayMetadata } from '@/lib/instantReplay';
import { usePlaybackControls } from '@/lib/usePlaybackControls';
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
import VenueAdvertisement from '@/components/VenueAdvertisement';
import { venueAssetUrl } from '@/lib/venueAdvertising';
import { useVenueAdvertising } from '@/lib/useVenueAdvertising';
import { formatScheduledTime, getScheduledEvents, scheduleStatus, type ScheduledEvent } from '@/lib/tdtvEventSchedule';
import WebrtcDiagnosticsPanel from '@/components/WebrtcDiagnosticsPanel';
import { initialRelayHealth } from '@/lib/relayHealth';
import type { TdtvLoopSlide } from '@/lib/broadcast';
import type { BroadcastChannel } from '@/lib/broadcast';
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

function ViewerScheduleItem({ channel, status, dateLabel, broadcastId, active, onSelect }: {
  channel: BroadcastChannel; status: string; dateLabel: string; broadcastId?: string;
  active: boolean; onSelect: () => void;
}) {
  const { record } = usePublicStandaloneMatch(broadcastId);
  const isLive = status === 'LIVE';
  return <button type="button" className={`schedule-item ${active ? 'active' : ''} ${isLive ? 'schedule-item--live' : ''}`}
    aria-pressed={active} onClick={onSelect}>
    <span className={`schedule-item-icon ${isLive ? 'is-live' : ''}`}>{isLive ? <Radio size={22} /> : <CalendarDays size={22} />}</span>
    <span className="schedule-item-copy">
      <strong>{channel.name}</strong>
      {record && <span>MATCH · {record.data.gameType} · Race to {record.data.players[0].raceTo} / {record.data.players[1].raceTo}</span>}
      {record && <span>{record.data.players[0].name} {record.data.players[0].score} – {record.data.players[1].score} {record.data.players[1].name}</span>}
      <span>{dateLabel}</span>
    </span>
    {isLive && <span className="schedule-live-badge">LIVE</span>}
  </button>;
}

export function ScheduledEventDetails({ event, now, watchable, onWatch }: {
  event: ScheduledEvent; now: number; watchable: boolean; onWatch: () => void;
}) {
  const status = scheduleStatus(event, now);
  const { record } = usePublicStandaloneMatch(event.broadcastId ?? undefined);
  return <section className="scheduled-event-details">
    <span className="schedule-live-badge">{status}</span>
    <p>{event.eventType === 'STANDALONE_MATCH' ? 'MATCH' : 'TOURNAMENT'}{event.gameType ? ` · ${event.gameType}` : ''}</p>
    <h1>{event.title}</h1>
    {event.players && <p>{event.players[0].name} vs. {event.players[1].name}<br />
      Race to {event.players[0].raceTo} / Race to {event.players[1].raceTo}</p>}
    {record && status === 'INTERRUPTED' && <p>Score: {record.data.players[0].score} – {record.data.players[1].score}</p>}
    <p>{formatScheduledTime(event.scheduledStart)}</p>
    <p>{[event.venue, event.location].filter(Boolean).join(' · ')}</p>
    {status === 'INTERRUPTED' ? <div role="status"><p>Broadcast interrupted</p><p>Attempting to reconnect…</p></div> :
      watchable ? <button type="button" onClick={onWatch}>Watch Live</button> :
      <p>{status === 'LIVE' ? 'The broadcast is connecting.' : 'This event has not started broadcasting.'}</p>}
  </section>;
}

export function ScheduledEventCard({ event, now, active, channelNumber, onSelect }: {
  event: ScheduledEvent; now: number; active: boolean; channelNumber?: string; onSelect: () => void;
}) {
  const { record } = usePublicStandaloneMatch(event.broadcastId ?? undefined);
  const status = scheduleStatus(event, now);
  return <button type="button" className={`schedule-item schedule-item--event ${active ? 'active' : ''}`}
    aria-pressed={active} onClick={onSelect}>
    <span className={`schedule-item-icon ${status === 'LIVE' ? 'is-live' : ''}`}>
      {status === 'LIVE' ? <Radio size={22} /> : <CalendarDays size={22} />}
    </span>
    <span className="schedule-item-copy">
      <strong>{event.title}</strong>
      <span>{event.eventType === 'STANDALONE_MATCH' ? 'MATCH' : 'TOURNAMENT'}{event.gameType ? ` · ${event.gameType}` : ''}</span>
      {event.players && <span>{event.players[0].name} vs. {event.players[1].name} · Race to {event.players[0].raceTo} / {event.players[1].raceTo}</span>}
      {record && (status === 'LIVE' || status === 'INTERRUPTED') && <span>{record.data.status === 'COMPLETED' ? 'FINAL · ' : ''}
        {record.data.players[0].score} – {record.data.players[1].score}</span>}
      <span>{formatScheduledTime(event.scheduledStart)}</span>
      <span>{[event.venue, event.location].filter(Boolean).join(' · ')}</span>
      {channelNumber && <span>Channel {channelNumber} · Watch Live</span>}
    </span>
    <span className={status === 'LIVE' ? 'schedule-live-badge' : 'schedule-event-badge'}>{status}</span>
  </button>;
}

export default function TdtvViewer({ eventChannelId }: { eventChannelId?: string } = {}) {
  const { channelId: routeChannelId } = useParams<{ channelId?: string }>();
  const channelId = eventChannelId ?? routeChannelId;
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
  const [replayState, setReplayState] = useState<{ channelId: string; sessionId: string | undefined; mode: 'LIVE' | 'REPLAY'; metadata: ReplayMetadata | null; standaloneMatch: boolean }>({
    channelId: '', sessionId: undefined, mode: 'LIVE', metadata: null, standaloneMatch: false
  });
  const controls = usePlaybackControls();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const { isVideoReady, readiness } = useVideoReadiness();
  const [isVideoPaused, setIsVideoPaused] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const playBroadcastSound = useBroadcastSounds(isMuted);
  const endedSoundSessionRef = useRef('');
  const previousBroadcastRef = useRef<{ route: string | undefined; session: string; live: boolean } | null>(null);
  const [relayStream, setRelayStream] = useState<MediaStream | null>(null);
  const [relayHealth, setRelayHealth] = useState(initialRelayHealth);
  const [playbackHealth, setPlaybackHealth] = useState('Not started');
  const [relayRetryVersion, setRelayRetryVersion] = useState(0);
  const [relayError, setRelayError] = useState<string | null>(null);
  const [relayNotice, setRelayNotice] = useState<string | null>(null);
  const [relayOverlay, setRelayOverlay] = useState<{ channelId: string; sessionId: string | undefined; frame: BroadcastOverlayFrame | null } | null>(null);
  const [relayIntro, setRelayIntro] = useState<{ channelId: string; sessionId: string | undefined; intro: Introduction | null } | null>(null);
  const [scheduledEvents, setScheduledEvents] = useState<ScheduledEvent[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [scheduleError, setScheduleError] = useState('');
  const [scheduleClock, setScheduleClock] = useState(Date.now);

  const schedule = useMemo(() => channels
    .filter((channel) => channel.id !== TDTV_LOOP_CHANNEL_ID && isWatchableTdtvChannel(channel))
    .map((channel) => {
      const publication = getBroadcastPublicationByChannelId(channel.id, isPublicTdtvSite);
      const tournament = tournaments.find((entry) =>
        entry.id === (publication?.tournamentId ?? channel.id)
      );
      return {
        channel,
        status: publication?.status ?? channel.status,
        broadcastId: publication?.broadcastId,
        tournamentId: publication?.tournamentId,
        date: publication?.scheduledStart ?? tournament?.date ?? null
      };
    })
    .sort((left, right) => {
      const leftDate = left.date ? new Date(left.date).getTime() : Number.MAX_SAFE_INTEGER;
      const rightDate = right.date ? new Date(right.date).getTime() : Number.MAX_SAFE_INTEGER;
      return leftDate - rightDate;
    }), [channels, tournaments, isPublicTdtvSite]);
  const guideItems = useMemo(() => {
    const associatedEvents = new Set(scheduledEvents.map((event) => event.tournamentId));
    const associatedBroadcasts = new Set(scheduledEvents.map((event) => event.broadcastId).filter(Boolean));
    return [
      ...scheduledEvents.map((event) => {
        const live = schedule.find((entry) => entry.tournamentId === event.tournamentId && entry.status === 'LIVE');
        const resolved = live ? { ...event, status: 'LIVE' as const, channelId: live.channel.id,
          broadcastId: live.broadcastId ?? null } : event;
        return { kind: 'event' as const, date: event.scheduledStart, event: resolved };
      }),
      ...schedule.filter((entry) => (!entry.tournamentId || !associatedEvents.has(entry.tournamentId)) &&
        (!entry.broadcastId || !associatedBroadcasts.has(entry.broadcastId)))
        .map((entry) => ({ kind: 'channel' as const, date: entry.date, entry }))
    ].sort((a, b) => (a.date ? Date.parse(a.date) : Number.MAX_SAFE_INTEGER) -
      (b.date ? Date.parse(b.date) : Number.MAX_SAFE_INTEGER));
  }, [scheduledEvents, schedule]);
  const selectedItem = guideItems.find((item) => item.kind === 'event' && item.event.tournamentId === selectedEventId);
  const selectedEvent = selectedItem?.kind === 'event' ? selectedItem.event : null;
  const isViewingScheduledEvent = Boolean(selectedEvent);
  const interruptedSelection = useRef<string | null>(null);

  useEffect(() => {
    if (!selectedEvent) {
      interruptedSelection.current = null;
      return;
    }
    if (selectedEvent.status === 'INTERRUPTED') interruptedSelection.current = selectedEvent.tournamentId;
    const live = schedule.find((entry) => entry.status === 'LIVE' &&
      entry.broadcastId === selectedEvent.broadcastId && entry.channel.id === selectedEvent.channelId);
    if (selectedEvent.status === 'LIVE' && interruptedSelection.current === selectedEvent.tournamentId && live) {
      interruptedSelection.current = null;
      setSelectedEventId(null);
      navigate(`/tdtv/channel/${live.channel.id}`);
    }
  }, [selectedEvent, schedule, navigate]);

  const activeChannel = useMemo(() => {
    const fallback = channelId
      ? channels.find((channel) => channel.id === channelId) ?? null
      : schedule[0]?.channel ?? channels.find((channel) => channel.id === TDTV_LOOP_CHANNEL_ID) ?? null;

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
  }, [channelId, schedule, channels]);
  const isLobbyChannel = activeChannel.id === TDTV_LOOP_CHANNEL_ID;
  const activeLobbySlide = lobbySlides[lobbySlideIndex % Math.max(1, lobbySlides.length)] ?? null;
  const activePublication = getBroadcastPublicationByChannelId(activeChannel.id, isPublicTdtvSite);
  const advertisingKey = !selectedEvent && !isLobbyChannel ? activePublication?.broadcastId : undefined;
  const advertising = useVenueAdvertising(advertisingKey);
  const venueLogo = venueAssetUrl(advertising?.branding?.logo_path);
  const standalone = usePublicStandaloneMatch(isLobbyChannel ? undefined : activePublication?.broadcastId);
  const directoryEntry = getTdtvBroadcastByChannelId(activeChannel.id);
  const completionKey = `${activeChannel.id}:${directoryEntry?.broadcastId ?? ''}:${directoryEntry?.status ?? ''}:${directoryEntry?.updatedAt ?? ''}`;
  const isCompletedChannel = !isLobbyChannel && completionResult?.key === completionKey && completionResult.completed;
  useEffect(() => {
    if (!selectedEventId && !channelId && activePublication?.status === 'LIVE') {
      navigate(`/tdtv/channel/${activeChannel.id}`, { replace: true });
    }
  }, [activeChannel.id, activePublication?.status, channelId, navigate, selectedEventId]);
  useReportViewerPresence(
    activePublication?.broadcastId,
    activePublication?.relaySessionId,
    !isViewingScheduledEvent && !isLobbyChannel && activePublication?.status === 'LIVE' && isVideoReady && !isVideoPaused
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
  const isStandalonePresentation = Boolean(standalone.record || activePublication?.tournamentId && activeTournament?.eventType === 'STANDALONE_MATCH' ||
    (isReplay && (replayState.standaloneMatch || replayState.metadata?.standalone !== undefined)));
  const activeIntro = relayIntro?.channelId === activeChannel.id &&
    relayIntro.sessionId === activePublication?.relaySessionId && relayIntro.intro &&
    relayIntro.intro.expiresAt > Date.now() && !isReplay && directoryEntry?.status !== 'ENDED'
    ? relayIntro.intro : null;
  const liveStreamUrl = isLobbyChannel ? '' : (activePublication?.streamUrl ?? '');
  useEffect(() => {
    const intro = relayIntro?.intro;
    if (!intro) return;
    const timer = window.setTimeout(() => {
      setRelayIntro((current) => current?.intro === intro ? { ...current, intro: null } : current);
    }, Math.max(0, intro.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [relayIntro?.intro]);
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
    let active = true;
    const refresh = () => {
      void getScheduledEvents().then((events) => {
        if (active) { setScheduledEvents(events); setScheduleError(''); setScheduleClock(Date.now()); }
      }).catch((error: unknown) => {
        if (active) {
          setScheduleError(error instanceof Error ? error.message : 'Unable to load the TDTV schedule.');
        }
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => { setSelectedEventId(null); }, [channelId]);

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
    if (relayStream || isViewingScheduledEvent || isLobbyChannel || isCompletedChannel ||
      !activePublication?.relaySessionId || directoryEntry?.status === 'ENDED' || directoryEntry?.status === 'CANCELLED') return;
    const retry = () => setRelayRetryVersion((version) => version + 1);
    const timer = window.setTimeout(retry, 15000);
    window.addEventListener('online', retry);
    return () => { window.clearTimeout(timer); window.removeEventListener('online', retry); };
  }, [relayStream, isViewingScheduledEvent, isLobbyChannel, isCompletedChannel, activePublication?.relaySessionId, directoryEntry?.status, relayRetryVersion]);

  useEffect(() => {
    const channelKey = activeChannel.id;
    const relaySessionId = activePublication?.relaySessionId;
    const updatePresentation = (presentation: ReplayPresentationState) => {
      replayLastSeenAtRef.current = Date.now();
      setReplayState({ channelId: channelKey, sessionId: relaySessionId, mode: presentation.mode, metadata: presentation.metadata,
        standaloneMatch: presentation.standaloneMatch === true });
      setRelayIntro({ channelId: channelKey, sessionId: relaySessionId, intro: presentation.intro ?? null });
    };
    resetStinger();
    updatePresentation({ mode: 'LIVE', speed: 1, metadata: null });
    if (!channelKey || isViewingScheduledEvent || isLobbyChannel || isCompletedChannel || directoryEntry?.status === 'ENDED') {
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
    setRelayHealth(initialRelayHealth());
    setPlaybackHealth('Not started');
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
        }, (value) => { if (!cancelled) setRelayHealth(value); });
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
  }, [activeChannel.id, activePublication?.relaySessionId, directoryEntry?.status, isLobbyChannel, isCompletedChannel, isViewingScheduledEvent, resetStinger, startStinger, playBroadcastSound, playEndSound, relayRetryVersion]);

  useEffect(() => {
    if (!isReplay) return;
    const timer = window.setInterval(() => {
      if (Date.now() - replayLastSeenAtRef.current > 15_000) {
        setReplayState((current) => ({ ...current, metadata: null }));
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
    const index = guideItems.findIndex((item) => item.kind === 'event'
      ? item.event.tournamentId === selectedEventId || (!selectedEventId && item.event.channelId === activeChannel.id)
      : !selectedEventId && item.entry.channel.id === activeChannel.id);
    if (isLobbyChannel && !selectedEventId) setSelectedIndex(0);
    else if (index >= 0) setSelectedIndex(index + 1);
  }, [activeChannel.id, isLobbyChannel, guideItems, selectedEventId]);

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
        setPlaybackHealth(error instanceof DOMException && error.name === 'NotAllowedError' ? 'Blocked by browser' : 'Playback failed');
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
      setPlaybackHealth(error instanceof DOMException && error.name === 'NotAllowedError' ? 'Blocked by browser' : 'Playback failed');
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
        setPlaybackHealth(error instanceof DOMException && error.name === 'NotAllowedError' ? 'Blocked by browser' : 'Playback failed');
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
    const selectIndex = (index: number) => {
      if (index === 0) {
        setSelectedEventId(null);
        navigate(`/tdtv/channel/${TDTV_LOOP_CHANNEL_ID}`);
        return;
      }
      const item = guideItems[index - 1];
      if (!item) return;
      if (item.kind === 'event') {
        const event = item.event;
        const watchable = event.channelId && schedule.some((entry) => entry.broadcastId === event.broadcastId);
        if (!watchable) { setSelectedEventId(event.tournamentId); return; }
        setSelectedEventId(null);
        navigate(`/tdtv/channel/${event.channelId}`);
      } else {
        setSelectedEventId(null);
        navigate(`/tdtv/channel/${item.entry.channel.id}`);
      }
    };
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = Math.min(selectedIndex + 1, guideItems.length);
      setSelectedIndex(next);
      selectIndex(next);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const next = Math.max(selectedIndex - 1, 0);
      setSelectedIndex(next);
      selectIndex(next);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      selectIndex(selectedIndex);
    }
  };

  return (
    <div className="tdtv-viewer-page" tabIndex={0} onKeyDown={handleRemoteKeys} onKeyDownCapture={controls.show}>
      <header className="viewer-header">
        <div className="viewer-brand-lockup">
          <img className="viewer-header-logo viewer-header-logo--tdtv" src={getPublicAssetPath('images/tdtv-header-logo.png')} alt="TDTV" />
          <span>Live Billiards Tournaments</span>
        </div>
        {isPlayerPortal && <Link className="viewer-account-link" to="/">Player dashboard</Link>}
        <img className="viewer-header-logo viewer-header-logo--promethean" src={getPublicAssetPath('images/promethean-header-logo.png')} alt="Promethean Games" />
      </header>
      {venueLogo && <div className="viewer-venue-brand"><img src={venueLogo} alt={`${advertising?.branding?.display_name} logo`} /></div>}

      <div className="viewer-layout">
        <main className="viewer-main">
          {selectedEvent ? <ScheduledEventDetails event={selectedEvent} now={scheduleClock}
            watchable={Boolean(selectedEvent.channelId && schedule.some((entry) => entry.broadcastId === selectedEvent.broadcastId))}
            onWatch={() => {
              const target = selectedEvent.channelId;
              if (!target) return;
              setSelectedEventId(null);
              navigate(`/tdtv/channel/${target}`);
            }} /> : <>
          <VenueAdvertisement id="TDTV-05" placement={advertising?.placements.find((item) => item.placement_id === 'TDTV-05')} />
          <section className={`viewer-player ${tdLogos?.bottom_right_path ? 'viewer-player--td-bottom-logo' : ''} ${activeIntro ? 'viewer-player--intro' : ''} ${(isStandalonePresentation || activeIntro) && !isLobbyChannel ? 'viewer-player--standalone' : ''}`} ref={playerRef}
            onPointerMove={controls.show} onPointerDown={controls.start}
            onFocusCapture={controls.focus} onBlurCapture={controls.blur}>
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
                  setPlaybackHealth('Playing');
                  readiness.playing();
                  setIsVideoPaused(false);
                  setRelayError(null);
                }}
                onWaiting={readiness.waiting}
                onPause={() => setIsVideoPaused(true)}
                onError={() => {
                  setPlaybackHealth('Media playback error');
                  readiness.unavailable();
                  setRelayError('The selected channel source could not be played.');
                }}
              />
            ) : null}
            {!isCompletedChannel && <BroadcastPlatformLogos status={(isStandalonePresentation || activeIntro) && !isLobbyChannel
              ? <TdtvPlaybackPill isLobbyChannel={false} isVideoReady={isVideoReady || isReplay} isReplay={isReplay} /> : undefined} />}
            {!isCompletedChannel && <TdBroadcastLogos logos={tdLogos} />}
            <div className="player-head">
              <button type="button" className="fullscreen-btn" onClick={toggleFullscreen} aria-label="Toggle fullscreen">
                <Maximize size={20} />
              </button>
            </div>
            {!isLobbyChannel && !isCompletedChannel && (!isVideoReady || directoryEntry?.status === 'ENDED') ? (
              <div className="viewer-feed-status" role="status" aria-live="polite">
                <strong>
                  {directoryEntry?.status === 'INTERRUPTED' ? 'Broadcast interrupted' :
                    completionError ? 'Tournament status unavailable' : relayError
                    ? 'Live feed connection failed'
                    : relayNotice
                      ? 'Using fallback network configuration'
                      : 'Waiting for live video'}
                </strong>
                <span>
                  {directoryEntry?.status === 'INTERRUPTED' ? 'Attempting to reconnect…' : completionError || (relayError ??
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
            ) : (isStandalonePresentation || activeIntro) ? <>
              {isReplay ? replayState.metadata?.standalone ? <StandaloneViewerScore snapshot={replayState.metadata.standalone} /> : null
                : activeIntro ? <PlayerIntroduction intro={activeIntro} />
                  : standalone.record ? <StandaloneViewerScore record={standalone.record} /> : null}
            </> : <ViewerMatchOverlay frame={activeOverlay} status={<TdtvPlaybackPill isLobbyChannel={false} isVideoReady={isVideoReady} isReplay={isReplay} />} />}
            {!isCompletedChannel && <div className={`player-controls ${controls.visible ? '' : 'player-controls--hidden'}`}>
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
          <VenueAdvertisement id="TDTV-03" placement={advertising?.placements.find((item) => item.placement_id === 'TDTV-03')} />
          {!isLobbyChannel && <WebrtcDiagnosticsPanel role="viewer" value={relayHealth} playback={playbackHealth} />}
          <TdtvChat
            key={`chat-${activePublication?.broadcastId ?? 'inactive'}`}
            tournamentId={isLobbyChannel ? null : activePublication?.broadcastId ?? null}
            isLive={isChatLive}
          />
          <VenueAdvertisement id="TDTV-08" placement={advertising?.placements.find((item) => item.placement_id === 'TDTV-08')} />
          {!standalone.record && <TdtvBracket
            key={`bracket-${activePublication?.broadcastId ?? 'inactive'}`}
            broadcastId={isLobbyChannel ? null : activePublication?.broadcastId ?? null}
          />}
          {standalone.record && standalone.error && <p role="status">Match score updates unavailable: {standalone.error}</p>}
          <section className="viewer-info">
            <div>
              <h2>{activeChannel.name}</h2>
              <p>{activeChannel.venue} • {activeChannel.location}</p>
            </div>
            {!standalone.record && <span className="viewer-info-next">{activeChannel.next}</span>}
          </section>
          </>}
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
              onClick={() => { setSelectedEventId(null); navigate(`/tdtv/channel/${TDTV_LOOP_CHANNEL_ID}`); }}
            >
              <span className="schedule-item-icon is-live"><Radio size={22} /></span>
              <span className="schedule-item-copy"><strong>Channel 00 - TDTV Lobby</strong><span>Always-on lobby</span></span>
              <span className="schedule-live-badge">LIVE</span>
            </button>
            {guideItems.map((item, index) => {
              if (item.kind === 'event') {
                const event = item.event;
                const liveEntry = event.channelId ? schedule.find((entry) => entry.broadcastId === event.broadcastId) : undefined;
                return <ScheduledEventCard key={event.tournamentId} event={event} now={scheduleClock}
                  active={selectedEventId === event.tournamentId} channelNumber={liveEntry?.channel.number}
                  onSelect={() => {
                    if (liveEntry && event.channelId) {
                      setSelectedEventId(null);
                      navigate(`/tdtv/channel/${event.channelId}`);
                    } else setSelectedEventId(event.tournamentId);
                  }} />;
              }
              const entry = item.entry;
              return <ViewerScheduleItem
                  key={entry.channel.id} channel={entry.channel} status={entry.status}
                  broadcastId={entry.broadcastId} active={!selectedEvent && entry.channel.id === activeChannel.id}
                  dateLabel={formatScheduleDate(entry.date, entry.channel.next)}
                  onSelect={() => {
                    setSelectedEventId(null);
                    setSelectedIndex(index + 1);
                    navigate(`/tdtv/channel/${entry.channel.id}`);
                  }} />;
            })}
            {scheduleError && <p role="status">{scheduleError}</p>}
            {guideItems.length === 0 ? (
              <div className="schedule-empty">
                <Trophy size={30} />
                <strong>No live tournaments available</strong>
                <span>Live broadcasts with a connected camera will appear here.</span>
              </div>
            ) : null}
          </div>
          <VenueAdvertisement id="TDTV-06" placement={advertising?.placements.find((item) => item.placement_id === 'TDTV-06')} />
        </aside>

      </div>
    </div>
  );
}
