import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Coins,
  Crown,
  Expand,
  GitBranch,
  Info,
  Layers3,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SlidersHorizontal,
  Trophy,
  Users,
  Video
} from 'lucide-react';
import QRCode from 'qrcode';
import { Link, useParams, useSearchParams, UNSAFE_DataRouterContext } from 'react-router-dom';
import BroadcastNavigationGuard from '@/components/BroadcastNavigationGuard';
import BroadcastHeartbeatHealth from '@/components/BroadcastHeartbeatHealth';
import WebrtcDiagnosticsPanel from '@/components/WebrtcDiagnosticsPanel';
import { initialRelayHealth } from '@/lib/relayHealth';
import PremiumFeatureOffer from '@/components/PremiumFeatureOffer';
import { canAccessEntitlement, getCurrentUser, getEffectiveTier } from '@/lib/auth';
import {
  type BroadcastStatus,
  type BroadcastCameraSource,
  type BroadcastRuntimeConfig,
  clearPublishedBroadcastLiveStream,
  createBroadcastPublicationOverlayConfig,
  getBroadcastOverlayFrames,
  getBroadcastRuntimeConfig,
  publishBroadcastLiveStream,
  saveBroadcastRuntimeConfig
} from '@/lib/broadcast';
import {
  getOwnedTdtvBroadcastByTournamentId,
  getTdtvBroadcastByChannelId,
  listMyTdtvChannels,
  reconcileBroadcastHeartbeat,
  refreshTdtvBroadcastDirectory,
  resolveTdtvChannel,
  subscribeToTdtvBroadcastDirectory,
  type ResolvedTdtvChannel
} from '@/lib/broadcastDirectory';
import {
  formatChannelOptionLabel,
  getBroadcastChannelAccessKey,
  getAllowedBroadcastChannelsForUser,
  getChannelNamingConventionHelp
} from '@/lib/channel';
import {
  getTierLimit,
  getTournamentPayoutPositionLimit
} from '@/lib/subscription';
import {
  PAYOUT_PERCENT_STEP,
  type Tournament,
  TournamentEngine,
  TournamentSeedMode,
  buildDefaultPayoutPercentages,
  calculatePrizeContributionPerPlayer,
  createUniversalPlayerProfile,
  findUniversalPlayerProfileByName,
  getTournamentMatchQueue,
  getTournamentCityState,
  assignTournamentTables,
  formatRaceSummary,
  getMatchRaceTo,
  getModifiedEliminationRacePlan,
  normalizePayoutPercentages
} from '@/lib/tournament';
import { useTournamentStore } from '@/store/tournamentStore';
import { loadStandaloneTournament } from '@/lib/loadStandaloneTournament';
import { getStandaloneMatch, type StoredStandaloneMatch } from '@/lib/standaloneMatchApi';
import { getMyEventSchedule, setEventSchedule } from '@/lib/tdtvEventSchedule';
import { toLocalDateTimeInput } from '@/lib/tournamentDate';
import { projectPublicStandaloneMatch } from '@/lib/standaloneMatch';
import StandaloneMatchScoring from '@/components/StandaloneMatchScoring';
import {
  createPairSignalClient,
  generatePairCode,
  generatePairSessionId,
  type PairSignalClient,
  type PairSignalMessage
} from '@/lib/webrtcPairing';
import type { HostChannelRelay } from '@/lib/liveRelay';
import {
  createTrimmedReplayClip,
  getReplayMetadataAt,
  isReplayCaptureSupported,
  replayStandaloneScore,
  RollingReplayRecorder,
  trimReplayClip,
  type ReplayClip,
  type ReplayMetadata
} from '@/lib/instantReplay';
import type { ReplayPresentationState } from '@/lib/liveRelay';
import {
  deleteLocalHighlight,
  listLocalHighlights,
  renameLocalHighlight,
  saveLocalHighlight,
  type SavedLocalHighlight
} from '@/lib/localHighlights';
import { broadcastHostSession } from '@/lib/broadcastHostSession';
import BroadcastPreviewStage from '@/components/broadcast/BroadcastPreviewStage';
import CameraThumbnail from '@/components/broadcast/CameraThumbnail';
import BroadcastMicrophoneControls from '@/components/BroadcastMicrophoneControls';
import { createPlayerIntroduction, type PlayerIntroduction } from '@/lib/playerIntroduction';
import { composeLiveMedia, composeReplayMedia, type LiveAudioSelection } from '@/lib/liveMicrophone';
import { requestLocalBroadcastMedia } from '@/lib/broadcastMedia';
import { useBroadcastController } from '@/lib/useBroadcastController';
import { useBroadcastViewerCount } from '@/lib/viewerPresence';
import TdLogoManager from '@/components/TdLogoManager';
import type { TdBroadcastLogos } from '@/lib/tdBroadcastLogos';
import RaceSettingsEditor from '@/components/RaceSettingsEditor';
import { getBroadcastMatchPlayers, getBroadcastMatchRaceTo, getBroadcastTableMatch, getNextBroadcastMatch } from '@/lib/broadcastMatch';
import { ParticipantStatusLink } from '@/components/ParticipantStatusLink';
import RegistrationManager from '@/components/RegistrationManager';
import { getNumberedRosterName, hasRosterName } from '@/lib/rosterNames';
import { registerTournamentPlayer } from '@/lib/playerRegistration';
import LocalHighlightReel from '@/components/LocalHighlightReel';
import {
  createRemotePhoneCameraSession,
  getRemotePhoneCameraSessions,
  MAX_REMOTE_PHONE_CAMERAS,
  subscribeToRemotePhoneCameraSessions,
  stopRemotePhoneCameraSession,
  type RemotePhoneCameraSession
} from '@/lib/remoteCameraPairing';
import { clearTournamentNetworkCameraPresence, stopTournamentCameraPresence, updateTournamentCameraPresence } from '@/lib/tournamentCameraPresence';
import { getAppRouteUrl, getPublicAssetPath } from '@/lib/appPaths';
import { isSupabaseConfigured } from '@/lib/supabase';
import { getPairingAvailabilityError } from '@/lib/webrtcPairing';
import { createApplicationReport } from '@/lib/applicationReports';
import { getTemporaryIceConfiguration } from '@/lib/turnIce';
import { describeIceCandidate, describeSelectedCandidatePair } from '@/lib/webrtcDiagnostics';
import { createCarouselScrollTracker, getCenteredCarouselScrollLeft } from '@/lib/matchCarousel';
import { useBroadcastSounds } from '@/lib/broadcastSounds';
import { usePreviewFullscreen } from '@/lib/usePreviewFullscreen';
import './Tournament.css';

const SEEDING_OPTIONS: { value: TournamentSeedMode; label: string }[] = [
  { value: 'RANDOM', label: 'Random' },
  { value: 'ENTERED', label: 'Entry Order' },
  { value: 'ALPHABETICAL', label: 'Alphabetical' },
  { value: 'MANUAL', label: 'Manual' }
];

type WorkflowTab = 'ROSTER' | 'PAYOUTS' | 'BRACKET' | 'BROADCAST';
type CameraInputMode = 'QR' | 'USB' | 'NETWORK';
type DisplayEntrant = {
  key: string;
  playerId: string | null;
  label: string;
  isBye: boolean;
};

const WORKFLOW_TABS = [
  { value: 'ROSTER', label: 'Roster', detail: 'Players', icon: Users },
  { value: 'PAYOUTS', label: 'Payouts', detail: 'Money', icon: Coins },
  { value: 'BRACKET', label: 'Bracket', detail: 'Matches', icon: GitBranch },
  { value: 'BROADCAST', label: 'Broadcast', detail: 'TDTV', icon: Video }
] as const;

const BROADCAST_UPSELL_FEATURES = [
  { title: 'Broadcast & Overlays', detail: 'Live scores, match info, and in-room production tools.', icon: Video },
  { title: 'Tournament Templates', detail: 'Save your setup and run the room faster next time.', icon: Layers3 },
  { title: 'Custom Race Formats', detail: 'Dial in the ruleset your event actually needs.', icon: SlidersHorizontal },
  { title: 'Tournament History', detail: 'Keep past events, stats, and repeatable workflows.', icon: BarChart3 },
  { title: 'TD Profile', detail: 'Build a recognizable operator identity around your events.', icon: Users }
] as const;

const EMPTY_TOURNAMENT: Tournament = {
  id: '',
  name: 'Loading tournament…',
  format: 'SINGLE_ELIMINATION',
  status: 'DRAFT',
  seedingMethod: 'ENTERED',
  tableCount: 1,
  isTemplate: false,
  players: [],
  matches: [],
  result: null,
  bracketGenerated: false,
  entryFee: 0,
  greenFee: 0,
  payoutPositions: 3,
  payoutPercentages: [],
  winnersRaceTo: 2,
  losersRaceTo: 1,
  raceShiftStartRound: null,
  winnersRaceToAfterShift: 1,
  losersRaceToAfterShift: 1,
  payouts: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString()
};

function formatLabel(value: string): string {
  return value.replace(/_/g, ' ');
}

export function ReplayErrorMessage({ error, captureSupported }: { error: string; captureSupported: boolean }) {
  return (
    <>
      {error}
      {!captureSupported && <strong className="replay-browser-advice"> Use another browser, such as Chrome, for instant replay.</strong>}
    </>
  );
}

export function WinnerShareLabel({ position, share, amount, formatter }: {
  position: number;
  share: number;
  amount: number | undefined;
  formatter: Intl.NumberFormat;
}) {
  return (
    <div className="share-row-label">
      <span>#{position}</span>
      <strong>{share}%</strong>
      <small>{amount === undefined ? 'Unavailable' : formatter.format(amount)}</small>
    </div>
  );
}

function isPeerConnected(peer: RTCPeerConnection): boolean {
  return peer.connectionState === 'connected';
}

function padChannelNumberForDisplay(value: number): string {
  return value >= 1000 ? String(value).padStart(4, '0') : String(value).padStart(3, '0');
}

function getTournamentStageLabel(matchCount: number, status: 'DRAFT' | 'READY' | 'ACTIVE' | 'COMPLETED', hasBracket: boolean): string {
  if (!hasBracket) return status === 'DRAFT' ? 'Setup' : 'Bracket Pending';
  if (status === 'COMPLETED') return 'Champion Crowned';
  if (matchCount <= 0) return status === 'READY' ? 'Opening Round' : 'In Progress';
  if (matchCount === 1) return 'Final';
  if (matchCount === 2) return 'Semifinal';
  if (matchCount === 4) return 'Quarterfinal';
  return `Round of ${matchCount * 2}`;
}

export default function Tournament() {
  const dataRouter = useContext(UNSAFE_DataRouterContext);
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const standaloneRoute = searchParams.get('standalone') === '1';
  const [standaloneLoading, setStandaloneLoading] = useState(standaloneRoute);
  const [standaloneLoadError, setStandaloneLoadError] = useState('');
  const broadcastController = useBroadcastController();
  const { openRelay: openBroadcastRelay, closeRelay: closeBroadcastRelay } = broadcastController;
  const {
    currentTournament: currentTournamentStore,
    setCurrentTournament,
    fetchTournament,
    addPlayer,
    removePlayer,
    reorderPlayers,
    generateBracket,
    startTournament,
    completeMatch,
    updateTournament,
    updateRaceSettings,
    error,
    clearError
  } = useTournamentStore();
  const currentTournament = currentTournamentStore ?? EMPTY_TOURNAMENT;
  const isStandalone = currentTournament.eventType === 'STANDALONE_MATCH';

  useEffect(() => subscribeToTdtvBroadcastDirectory(() => {
    setDirectoryVersion((version) => version + 1);
  }), []);

  const [newPlayerName, setNewPlayerName] = useState('');
  const [lateByeId, setLateByeId] = useState('');
  const [newPlayerEmail, setNewPlayerEmail] = useState('');
  const [playerRegistrationError, setPlayerRegistrationError] = useState('');
  const [playerRegistrationNotice, setPlayerRegistrationNotice] = useState('');
  const [duplicatePlayerName, setDuplicatePlayerName] = useState(false);
  const [seedingMode, setSeedingMode] = useState<TournamentSeedMode>('ENTERED');
  const [manualOrder, setManualOrder] = useState<string[]>([]);
  const [manualSeedDraftOrder, setManualSeedDraftOrder] = useState<string[]>([]);
  const [draggingManualSeedId, setDraggingManualSeedId] = useState<string | null>(null);
  const [isManualSeedModalOpen, setIsManualSeedModalOpen] = useState(false);
  const [workflowTab, setWorkflowTab] = useState<WorkflowTab>('ROSTER');
  const [broadcastHubOpened, setBroadcastHubOpened] = useState(false);
  const [payoutPositionsInput, setPayoutPositionsInput] = useState<number>(3);
  const [payoutShareDraft, setPayoutShareDraft] = useState<number[]>([]);
  const [payoutSaveNotice, setPayoutSaveNotice] = useState('');
  const [isPayoutOverrideOpen, setIsPayoutOverrideOpen] = useState(false);
  const [isBracketExpanded, setIsBracketExpanded] = useState(false);
  const [broadcastConfig, setBroadcastConfig] = useState<BroadcastRuntimeConfig>(() => getBroadcastRuntimeConfig());
  const [tdLogoState, setTdLogoState] = useState<{ tournamentId: string; logos: TdBroadcastLogos | null } | null>(null);
  const tdLogos = tdLogoState?.tournamentId === currentTournament.id && currentTournament.id === id ? tdLogoState.logos : null;
  const handleTdLogosChange = useCallback((logos: TdBroadcastLogos | null) => {
    setTdLogoState({ tournamentId: currentTournament.id, logos });
  }, [currentTournament.id]);
  const [cameraSourceId, setCameraSourceId] = useState('');
  const [cameraInputMode, setCameraInputMode] = useState<CameraInputMode>('QR');
  const [cameraConnectionState, setCameraConnectionState] = useState<'DISCONNECTED' | 'CONNECTED'>('DISCONNECTED');
  const [isCameraScanning, setIsCameraScanning] = useState(false);
  const [isCameraConnecting, setIsCameraConnecting] = useState(false);
  const [isRemotePairConnecting, setIsRemotePairConnecting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [channelResolution, setChannelResolution] = useState<{
    key: string; channel: ResolvedTdtvChannel | null; error: string;
  } | null>(null);
  const [channelRetry, setChannelRetry] = useState(0);
  const [channelChoice, setChannelChoice] = useState<{ key: string; id: string } | null>(null);
  const [channelList, setChannelList] = useState<{
    key: string; channels: ResolvedTdtvChannel[]; error: string; loading: boolean;
  } | null>(null);
  const [cameraStatusNote, setCameraStatusNote] = useState<string>('Idle');
  const [cameraPairCode, setCameraPairCode] = useState(() => broadcastHostSession.pairCode);
  const [cameraPairStatus, setCameraPairStatus] = useState('Not paired');
  const [phoneCameraSessions, setPhoneCameraSessions] = useState<RemotePhoneCameraSession[]>(getRemotePhoneCameraSessions);
  const [selectedPhoneCameraId, setSelectedPhoneCameraId] = useState(
    () => getRemotePhoneCameraSessions()[0]?.cameraId ?? 'remote-phone-1'
  );
  const selectedPhoneCameraIdRef = useRef(selectedPhoneCameraId);
  selectedPhoneCameraIdRef.current = selectedPhoneCameraId;
  const [phonePairQrDataUrls, setPhonePairQrDataUrls] = useState<Record<string, string>>({});
  const [activePreviewStream, setActivePreviewStream] = useState<MediaStream | null>(() => broadcastHostSession.stream);
  const [replayAvailableMs, setReplayAvailableMs] = useState(0);
  const [broadcastSoundsMuted, setBroadcastSoundsMuted] = useState(true);
  const playBroadcastSound = useBroadcastSounds(broadcastSoundsMuted);
  const previousLiveCameraRef = useRef('');
  const [replayBufferError, setReplayBufferError] = useState<string | null>(null);
  const [replayClip, setReplayClip] = useState<ReplayClip | null>(null);
  const [replayPreviewMetadata, setReplayPreviewMetadata] = useState<ReplayMetadata | null>(null);
  const [replayClipSavedId, setReplayClipSavedId] = useState<string | null>(null);
  const [replayClipUrl, setReplayClipUrl] = useState('');
  const [replayVideoReady, setReplayVideoReady] = useState(false);
  const [replayStartMs, setReplayStartMs] = useState(0);
  const [replayEndMs, setReplayEndMs] = useState(0);
  const [replaySpeed, setReplaySpeed] = useState<1 | 0.5>(1);
  const [replayPreviewPlaying, setReplayPreviewPlaying] = useState(false);
  const [replayCapturePending, setReplayCapturePending] = useState(false);
  const [replaySavePending, setReplaySavePending] = useState(false);
  const [isReplayAiring, setIsReplayAiring] = useState(false);
  const [replayOutputStream, setReplayOutputStream] = useState<MediaStream | null>(null);
  const [savedHighlights, setSavedHighlights] = useState<SavedLocalHighlight[]>([]);
  const [replayStorageError, setReplayStorageError] = useState<string | null>(null);
  const [previewVideoActive, setPreviewVideoActive] = useState(false);
  const [networkCameraName, setNetworkCameraName] = useState('Network Camera');
  const [networkCameraUrl, setNetworkCameraUrl] = useState('');
  const [isGoLiveConfirmOpen, setIsGoLiveConfirmOpen] = useState(false);
  const [broadcastScheduleInput, setBroadcastScheduleInput] = useState(() => {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    return now.toISOString().slice(0, 16);
  });
  const [isBroadcastSaving, setIsBroadcastSaving] = useState(false);
  const [hasPublicSchedule, setHasPublicSchedule] = useState(false);
  const [, setDirectoryVersion] = useState(0);
  const [relayRetryVersion, setRelayRetryVersion] = useState(0);
  const [relayHealth, setRelayHealth] = useState(initialRelayHealth);
  const [hostRelaySessionId, setHostRelaySessionId] = useState(() => broadcastHostSession.relay?.relaySessionId ?? '');
  const [tosConfirmChecked, setTosConfirmChecked] = useState(false);
  const [identityPromptOpenByPlayerId, setIdentityPromptOpenByPlayerId] = useState<Record<string, boolean>>({});
  const [identityEmailByPlayerId, setIdentityEmailByPlayerId] = useState<Record<string, string>>({});
  const [activeBracketMatchId, setActiveBracketMatchId] = useState<string | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const previewShellRef = useRef<HTMLDivElement | null>(null);
  const previewFullscreen = usePreviewFullscreen(previewShellRef, workflowTab === 'BROADCAST');
  const activeCameraStreamRef = useRef<MediaStream | null>(broadcastHostSession.stream);
  const remoteVideoTrackRef = useRef<MediaStreamTrack | null>(null);
  const registeredPhoneCameraIdsRef = useRef(new Set<string>());
  const knownPhoneCameraIdsRef = useRef(new Set<string>());
  const pairSignalClientRef = useRef<PairSignalClient | null>(null);
  const pairPeerRef = useRef<RTCPeerConnection | null>(null);
  const activePairCodeRef = useRef<string>('');
  const activeHostSessionIdRef = useRef<string>('');
  const activeSenderSessionIdRef = useRef<string>('');
  const remoteCameraRegisteredRef = useRef(false);
  const hostSignalSequenceRef = useRef(0);
  const hostIceSequenceRef = useRef(0);
  const hostPreviewAttachSequenceRef = useRef(0);
  const offerInFlightRef = useRef(false);
  const offerTimeoutRef = useRef<number | null>(null);
  const offerResendLoopRef = useRef<number | null>(null);
  const offerResendAttemptRef = useRef(0);
  const senderReadySeenRef = useRef(false);
  const senderAnswerSeenRef = useRef(false);
  const hostIceSentLoggedRef = useRef(false);
  const senderIceReceivedLoggedRef = useRef(false);
  const liveRelayRef = useRef<HostChannelRelay | null>(broadcastHostSession.relay);
  const replayRecorderRef = useRef<RollingReplayRecorder | null>(null);
  const replayCaptureLockRef = useRef(false);
  const replayVideoRef = useRef<HTMLVideoElement | null>(null);
  const replayOutputStreamRef = useRef<MediaStream | null>(null);
  const replayAiringRef = useRef(false);
  const replayLiveStreamRef = useRef(activePreviewStream);
  const liveAudioRef = useRef<LiveAudioSelection>({ kind: 'camera' });
  const [replayAudioRevision, setReplayAudioRevision] = useState(0);
  const liveCameraRef = useRef(activePreviewStream);
  liveCameraRef.current = activePreviewStream;
  replayLiveStreamRef.current = activePreviewStream ? composeLiveMedia(activePreviewStream, liveAudioRef.current) : null;
  const replayPresentationRef = useRef<ReplayPresentationState>({ mode: 'LIVE', speed: 1, metadata: null });
  const [playerIntro, setPlayerIntro] = useState<PlayerIntroduction | null>(null);
  const [previewStandaloneMatch, setPreviewStandaloneMatch] = useState<StoredStandaloneMatch | null>(null);
  const playerIntroRef = useRef<PlayerIntroduction | null>(null);
  const introRequestRef = useRef(0);
  const [introBusy, setIntroBusy] = useState(false);
  const lastSentReplayPresentationRef = useRef('');
  const pendingIncomingIceCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const matchCarouselTrackRef = useRef<HTMLDivElement | null>(null);
  const matchCarouselCardRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [matchCarouselScrollTracker] = useState(createCarouselScrollTracker);

  const invalidateReplayAudio = useCallback(() => {
    const recorder = replayRecorderRef.current;
    replayRecorderRef.current = null;
    void recorder?.stop();
    setReplayAvailableMs(0);
    setReplayAudioRevision((value) => value + 1);
  }, []);

  const handleMicrophoneChange = useCallback(async (track: MediaStreamTrack | null, deviceId: string) => {
    invalidateReplayAudio();
    const next: LiveAudioSelection = deviceId === 'camera-audio' ? { kind: 'camera' }
      : track ? { kind: 'microphone', track } : { kind: 'none' };
    const camera = liveCameraRef.current;
    const relay = liveRelayRef.current;
    if (camera && relay && !replayAiringRef.current) {
      await relay.updateStream(composeLiveMedia(camera, next));
      const latestCamera = liveCameraRef.current;
      if (latestCamera && latestCamera !== camera && !replayAiringRef.current) {
        try {
          await relay.updateStream(composeLiveMedia(latestCamera, next));
        } catch (error) {
          try {
            await relay.updateStream(composeLiveMedia(latestCamera, liveAudioRef.current));
          } catch (restoreError) {
            console.error('Unable to restore the previous broadcast audio:', restoreError);
          }
          throw error;
        }
      }
    }
    liveAudioRef.current = next;
    invalidateReplayAudio();
    const currentCamera = liveCameraRef.current;
    replayLiveStreamRef.current = currentCamera ? composeLiveMedia(currentCamera, next) : null;
    if (relay && currentCamera && !replayAiringRef.current) {
      publishBroadcastLiveStream(relay.channelId, composeLiveMedia(currentCamera, next));
    }
  }, [invalidateReplayAudio]);

  const setFocusedMatch = useCallback((matchId: string) => {
    matchCarouselScrollTracker.cancel();
    setActiveBracketMatchId(matchId);
    const track = matchCarouselTrackRef.current;
    const target = matchCarouselCardRefs.current[matchId];
    if (!track || !target) return;
    const trackBounds = track.getBoundingClientRect();
    const targetBounds = target.getBoundingClientRect();
    track.scrollTo({
      left: getCenteredCarouselScrollLeft(
        track.scrollLeft, trackBounds.left, trackBounds.width, targetBounds.left, targetBounds.width
      ),
      behavior: 'smooth'
    });
  }, [matchCarouselScrollTracker]);

  const reportHostConnectionEvent = useCallback(
    (stage: string, detail: string, severity: 'INFO' | 'WARN' | 'ERROR' | 'FATAL' = 'INFO', pairCodeOverride?: string) => {
      const pairCode = pairCodeOverride ?? activePairCodeRef.current ?? cameraPairCode ?? 'pending';
      void createApplicationReport({
        occurred_at: new Date().toISOString(),
        source: 'web-host-connection',
        severity,
        title: `Host connection event: ${stage}`,
        summary: detail,
        exception_class: 'HostConnectionEvent',
        message: detail,
        stack_trace: `stage=${stage}; pairCode=${pairCode}; detail=${detail}`,
        thread_name: 'main',
        package_name: 'web.tdiab.host',
        app_name: 'TDTV Host',
        version_name: '1.0',
        version_code: 1,
        build_type: import.meta.env.MODE || 'web',
        device_model: navigator.userAgent,
        device_manufacturer: navigator.platform,
        android_version: 'n/a',
        sdk_int: 0,
        file_path: `host:${pairCode}`,
        upload_status: 'synced'
      });
    },
    [cameraPairCode]
  );

  const describeHostPeerState = useCallback((peer: RTCPeerConnection | null | undefined) => {
    if (!peer) return 'peer=none';
    return `peerState=${peer.connectionState}; iceState=${peer.iceConnectionState}; signalingState=${peer.signalingState}; gatheringState=${peer.iceGatheringState}`;
  }, []);

  const handleSelectCameraInputMode = (nextMode: CameraInputMode) => {
    setCameraInputMode(nextMode);
    if (nextMode === 'QR') {
      setCameraSourceId(selectedPhoneCameraId);
      return;
    }
    if (nextMode === 'USB') {
      const preferredUsbCamera =
        broadcastConfig.cameraList.find((camera) => camera.id === broadcastConfig.cameraId && (camera.type === 'USB' || camera.type === 'OBS')) ??
        broadcastConfig.cameraList.find((camera) => camera.type === 'USB' || camera.type === 'OBS') ??
        usbAndCaptureSources[0];
      if (preferredUsbCamera) {
        setCameraSourceId(preferredUsbCamera.id);
      }
      return;
    }
    if (nextMode === 'NETWORK') {
      const nextNetworkSource =
        broadcastConfig.cameraList.find((camera) => camera.id === broadcastConfig.cameraId && camera.type === 'NETWORK') ??
        broadcastConfig.cameraList.find((camera) => camera.type === 'NETWORK') ??
        null;
      if (nextNetworkSource) {
        setNetworkCameraName(nextNetworkSource.name);
        setNetworkCameraUrl(nextNetworkSource.streamUrl ?? '');
        setCameraSourceId(nextNetworkSource.id);
      }
    }
  };

  useEffect(() => {
    let active = true;
    if (!id) {
      setCurrentTournament(null);
      clearError();
      return;
    }

    clearError();
    setCurrentTournament(null);
    if (standaloneRoute) {
      setStandaloneLoading(true);
      setStandaloneLoadError('');
      void loadStandaloneTournament(id).then(() => {
        if (active) fetchTournament(id);
      }).catch((reason: unknown) => {
        if (active) setStandaloneLoadError(reason instanceof Error ? reason.message : 'Unable to load the match.');
      }).finally(() => { if (active) setStandaloneLoading(false); });
    } else {
      fetchTournament(id);
    }
    return () => { active = false; };
  }, [clearError, fetchTournament, id, setCurrentTournament, standaloneRoute]);

  useEffect(() => {
    setPayoutSaveNotice('');
  }, [id]);

  useEffect(() => {
    setSeedingMode(currentTournament.seedingMethod ?? 'ENTERED');
    setPayoutPositionsInput(currentTournament.payoutPositions ?? 3);
    setPayoutShareDraft(
      normalizePayoutPercentages(currentTournament.payoutPercentages, Math.max(1, currentTournament.payoutPositions ?? 1))
    );
  }, [
    currentTournament?.id,
    currentTournament?.seedingMethod,
    currentTournament?.payoutPercentages,
    currentTournament?.payoutPositions
  ]);

  useEffect(() => {
    const nextPositions = Math.max(1, Number(payoutPositionsInput || 1));
    setPayoutShareDraft((current) => normalizePayoutPercentages(current, nextPositions));
  }, [payoutPositionsInput]);

  useEffect(() => {
    if (currentTournament?.status === 'ACTIVE' && !isStandalone) {
      setWorkflowTab('BRACKET');
    }
  }, [currentTournament?.status, isStandalone]);

  useEffect(() => {
    if (currentTournament.id === id && isStandalone) {
      setWorkflowTab('BROADCAST');
    }
  }, [currentTournament.id, id, isStandalone]);

  useEffect(() => {
    if (workflowTab === 'BROADCAST') setBroadcastHubOpened(true);
  }, [workflowTab]);

  useEffect(() => {
    if (!isBracketExpanded) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsBracketExpanded(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [isBracketExpanded]);

  const players = useMemo(
    () => (Array.isArray(currentTournament.players) ? currentTournament.players : []),
    [currentTournament.players]
  );
  const matches = useMemo(
    () => (Array.isArray(currentTournament.matches) ? currentTournament.matches : []),
    [currentTournament.matches]
  );
  const savedPayoutCalculation = useMemo(() => TournamentEngine.calculatePayouts(currentTournament), [currentTournament]);
  const payouts = savedPayoutCalculation.payouts;
  const payoutPreview = useMemo(() => TournamentEngine.calculatePayouts({
    ...currentTournament,
    payoutPositions: payoutPositionsInput,
    payoutPercentages: payoutShareDraft
  }), [currentTournament, payoutPositionsInput, payoutShareDraft]);
  const currencyFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

  const paidOutSlots = Math.max(1, Math.min(currentTournament?.payoutPositions || 1, players.length));
  const totalEntryPerPlayer = Math.max(0, Number(currentTournament?.entryFee ?? 0));
  const greenFeePerPlayer = Math.max(0, Number(currentTournament?.greenFee ?? 0));
  const prizeContributionPerPlayer = calculatePrizeContributionPerPlayer(totalEntryPerPlayer, greenFeePerPlayer);
  const totalCollected = totalEntryPerPlayer * players.length;
  const totalGreenFees = greenFeePerPlayer * players.length;
  const projectedPrizePool = payoutPreview.totalPool;
  const totalPrizePool = payouts.reduce((sum, payout) => sum + (Number(payout.amount) || 0), 0);
  const payoutShareTotal = payoutShareDraft.reduce((sum, value) => sum + value, 0);
  const currentUser = getCurrentUser();
  const accessTier = getEffectiveTier(currentUser);
  const broadcastChannelAccessKey = getBroadcastChannelAccessKey(currentUser);
  const allowedBroadcastChannels = useMemo(
    () => {
      const user = getCurrentUser();
      return !isSupabaseConfigured && getBroadcastChannelAccessKey(user) === broadcastChannelAccessKey
        ? getAllowedBroadcastChannelsForUser(user)
        : [];
    },
    [broadcastChannelAccessKey]
  );
  const isPayingMember = canAccessEntitlement(currentUser, 'broadcast.local');
  const canUseTdChannelHub = canAccessEntitlement(currentUser, 'broadcast.tdtv');
  const channelContextKey = JSON.stringify([currentTournament.id, broadcastChannelAccessKey]);
  const existingChannelId = channelChoice?.key === channelContextKey ? channelChoice.id : undefined;
  const channelResolutionKey = JSON.stringify([channelContextKey, existingChannelId ?? '']);
  const currentTdtvPublication = currentTournament?.id
    ? getOwnedTdtvBroadcastByTournamentId(currentTournament.id)
    : null;
  useEffect(() => {
    if (!isSupabaseConfigured || !canUseTdChannelHub || !currentTournament.id || workflowTab !== 'BROADCAST') return;
    let active = true;
    setChannelList({ key: channelContextKey, channels: [], error: '', loading: true });
    void listMyTdtvChannels().then((channels) => {
      if (active) setChannelList({ key: channelContextKey, channels, error: '', loading: false });
    }).catch((error: unknown) => {
      if (active) setChannelList({
        key: channelContextKey, channels: [],
        error: error instanceof Error ? error.message : 'Unable to load your TDTV channels.', loading: false
      });
    });
    return () => { active = false; };
  }, [canUseTdChannelHub, channelContextKey, channelRetry, currentTournament.id, workflowTab]);
  useEffect(() => {
    if (!isSupabaseConfigured || !canUseTdChannelHub || !currentTournament.id || workflowTab !== 'BROADCAST') return;
    let active = true;
    setChannelResolution((previous) => ({
      key: channelResolutionKey, channel: previous?.key === channelResolutionKey ? previous.channel : null, error: ''
    }));
    void resolveTdtvChannel(currentTournament.id, existingChannelId).then((channel) => {
      if (active) setChannelResolution({ key: channelResolutionKey, channel, error: '' });
    }).catch((error: unknown) => {
      if (active) setChannelResolution((previous) => ({
        key: channelResolutionKey, channel: previous?.key === channelResolutionKey ? previous.channel : null,
        error: error instanceof Error ? error.message : 'Unable to resolve the TDTV channel.'
      }));
    });
    return () => { active = false; };
  }, [canUseTdChannelHub, channelResolutionKey, channelRetry, currentTournament.id,
    currentTdtvPublication?.channelId, currentTdtvPublication?.channelNumber, existingChannelId, workflowTab]);
  useEffect(() => {
    const retry = () => setChannelRetry((version) => version + 1);
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, []);
  useEffect(() => {
    if (!isSupabaseConfigured || !canUseTdChannelHub || !currentTournament.id) return;
    let active = true;
    void getMyEventSchedule(currentTournament.id).then((listing) => {
      if (!active) return;
      setHasPublicSchedule(listing?.public ?? false);
      if (listing) setBroadcastScheduleInput(toLocalDateTimeInput(listing.scheduledStart));
      else if (currentTournament.date) setBroadcastScheduleInput(toLocalDateTimeInput(currentTournament.date));
    }).catch((error: unknown) => {
      if (active) setCameraError(error instanceof Error ? error.message : 'Unable to load the public schedule.');
    });
    return () => { active = false; };
  }, [canUseTdChannelHub, currentTournament.id, currentTournament.date]);
  const canUseQrCamera = isPayingMember;
  const canUseUsbCamera = isPayingMember;
  const canUseNetworkCamera = canAccessEntitlement(currentUser, 'broadcast.tdtv');
  const viewerCount = useBroadcastViewerCount(currentTdtvPublication?.broadcastId);
  const adminAssignedChannel = currentTdtvPublication?.adminAssignedChannel &&
    currentTdtvPublication.status !== 'ENDED' && currentTdtvPublication.status !== 'CANCELLED'
    ? currentTdtvPublication : null;
  const selectedBroadcastChannel = useMemo(() => {
    if (isSupabaseConfigured) {
      const resolved = channelResolution?.key === channelResolutionKey ? channelResolution.channel : null;
      if (!resolved) return null;
      return {
        id: resolved.channelId,
        number: Number(resolved.channelNumber),
        type: resolved.channelType.toUpperCase() === 'VENUE' ? 'VENUE' as const : 'TD' as const,
        status: 'ACTIVE' as const,
        entityType: resolved.channelType.toUpperCase() === 'VENUE' ? 'VENUE' as const : 'TD' as const,
        entityId: resolved.ownerId,
        entityName: 'Assigned by TDTV',
        createdAt: ''
      };
    }
    return allowedBroadcastChannels.find((channel) => channel.id === broadcastConfig.channelId) ??
      allowedBroadcastChannels[0] ?? null;
  }, [allowedBroadcastChannels, broadcastConfig.channelId, channelResolution, channelResolutionKey]);
  const canUsePlayerIdentity = canAccessEntitlement(currentUser, 'players.universal_id');
  const maxCameraFeeds = getTierLimit(accessTier, 'cameraFeeds');
  const canUseInstantReplay = canAccessEntitlement(currentUser, 'broadcast.instant_replay');
  const replayCaptureSupported = isReplayCaptureSupported();

  const totalTables = Math.max(1, Math.floor(Number(currentTournament?.tableCount || 1)));
  const tableOptions = Array.from({ length: totalTables }, (_, index) => index + 1);
  const connectedCameraIds = useMemo(
    () => broadcastConfig.connectedCameraIds ?? [],
    [broadcastConfig.connectedCameraIds]
  );
  const mappedConnectedCameraIds = useMemo(
    () =>
      connectedCameraIds.filter((cameraId) => {
        const mappedTable = broadcastConfig.cameraTableMap?.[cameraId] ?? 0;
        return Number(mappedTable) > 0;
      }),
    [broadcastConfig.cameraTableMap, connectedCameraIds]
  );
  const schedulableMatches = useMemo(
    () =>
      matches
        .filter(
          (match) =>
            Array.isArray(match.entrants) &&
            match.entrants.length > 1 &&
            match.state !== 'COMPLETE' &&
            match.state !== 'BYE' &&
            (match.sourceDependencies ?? []).every((dependency) =>
              (match.resolvedDependencies ?? []).includes(dependency)
            )
        )
        .sort((a, b) => (a.round === b.round ? a.slot - b.slot : a.round - b.round)),
    [matches]
  );
  const activeReadyMatches = useMemo(
    () => schedulableMatches.filter((match) => match.state === 'READY' || match.state === 'IN_PROGRESS'),
    [schedulableMatches]
  );
  const actionableMatches = useMemo(
    () =>
      activeReadyMatches.length > 0
        ? activeReadyMatches
        : currentTournament?.status === 'ACTIVE'
          ? schedulableMatches.filter((match) => match.state === 'PENDING').slice(0, totalTables)
          : [],
    [activeReadyMatches, currentTournament?.status, schedulableMatches, totalTables]
  );
  const tableAssignments = useMemo(
    () => assignTournamentTables(actionableMatches, totalTables, currentTournament?.tableAssignments),
    [actionableMatches, currentTournament?.tableAssignments, totalTables]
  );
  const buildReplayMetadata = useCallback((): ReplayMetadata => {
    const tableNumber = Number(broadcastConfig.cameraTableMap?.[broadcastConfig.cameraId] ?? 0);
    const activeMatch = getBroadcastTableMatch(actionableMatches, tableNumber, tableAssignments);
    const entrants = activeMatch?.entrants ?? [];
    const playerSnapshots = entrants.slice(0, 2).map((entrantId) => {
      const player = players.find((entry) => entry.id === entrantId);
      return {
        id: player?.id ?? '',
        name: player?.displayName ?? 'Open table',
        score: Number(player?.wins ?? 0)
      };
    });
    const replayPlayers: ReplayMetadata['players'] = [
      playerSnapshots[0] ?? { id: '', name: 'Open table', score: 0 },
      playerSnapshots[1] ?? { id: '', name: 'Open table', score: 0 }
    ];
    return {
      tournamentId: currentTournament?.id ?? '',
      tournamentName: currentTournament?.name ?? selectedBroadcastChannel?.entityName ?? 'Tournament',
      matchId: activeMatch?.id ?? null,
      channelId: selectedBroadcastChannel?.id ?? currentTdtvPublication?.channelId ?? '',
      tableNumber: tableNumber > 0 ? tableNumber : null,
      round: activeMatch?.round ?? null,
      stage: activeMatch?.stage ?? null,
      players: replayPlayers,
      raceTo: currentTournament ? getBroadcastMatchRaceTo(activeMatch, currentTournament) ?? null : null,
      matchStatus: activeMatch?.state ?? null,
      ...(currentTournament?.eventType === 'STANDALONE_MATCH' ? {
        standalone: previewStandaloneMatch?.tournamentId === currentTournament.id
          ? replayStandaloneScore(previewStandaloneMatch) : null
      } : {})
    };
  }, [
    actionableMatches,
    broadcastConfig.cameraId,
    broadcastConfig.cameraTableMap,
    currentTournament,
    currentTdtvPublication?.channelId,
    players,
    previewStandaloneMatch,
    selectedBroadcastChannel,
    tableAssignments
  ]);
  const replayMetadataGetterRef = useRef(buildReplayMetadata);
  replayMetadataGetterRef.current = buildReplayMetadata;
  const replayStandaloneRef = useRef(false);
  replayStandaloneRef.current = currentTournament?.eventType === 'STANDALONE_MATCH';
  const publishReplayPresentation = useCallback((presentation: ReplayPresentationState) => {
    const combined = { ...presentation, intro: playerIntroRef.current, standaloneMatch: replayStandaloneRef.current };
    replayPresentationRef.current = combined;
    const serialized = JSON.stringify(combined);
    if (serialized === lastSentReplayPresentationRef.current) return;
    lastSentReplayPresentationRef.current = serialized;
    void liveRelayRef.current?.updatePresentation(combined).catch((error) => {
      setCameraError(error instanceof Error ? error.message : 'Unable to update the TDTV replay presentation.');
    });
  }, []);

  const updatePlayerIntro = useCallback((intro: PlayerIntroduction | null, publish: boolean) => {
    introRequestRef.current += 1;
    playerIntroRef.current = intro;
    setPlayerIntro(intro);
    if (publish) publishReplayPresentation(replayPresentationRef.current);
  }, [publishReplayPresentation]);

  useEffect(() => () => { introRequestRef.current += 1; }, []);

  useEffect(() => {
    if ((currentTdtvPublication?.status === 'ENDED' || currentTdtvPublication?.status === 'CANCELLED') && playerIntroRef.current) {
      updatePlayerIntro(null, false);
    }
  }, [currentTdtvPublication?.status, updatePlayerIntro]);

  useEffect(() => {
    if (!playerIntro) return;
    const timer = window.setTimeout(() => {
      if (playerIntroRef.current === playerIntro) {
        updatePlayerIntro(null, broadcastConfig.streamStatus === 'LIVE');
      }
    }, Math.max(0, playerIntro.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [playerIntro, broadcastConfig.streamStatus, updatePlayerIntro]);

  const handlePlayerIntro = async () => {
    if (playerIntroRef.current) {
      updatePlayerIntro(null, broadcastConfig.streamStatus === 'LIVE');
      return;
    }
    if (!id || introBusy) return;
    setIntroBusy(true);
    const request = ++introRequestRef.current;
    try {
      const match = await getStandaloneMatch(id);
      if (request !== introRequestRef.current) return;
      updatePlayerIntro(createPlayerIntroduction(match.details), broadcastConfig.streamStatus === 'LIVE');
    } catch (error) {
      if (request === introRequestRef.current) {
        setCameraError(error instanceof Error ? error.message : 'Unable to load player introduction.');
      }
    } finally {
      setIntroBusy(false);
    }
  };

  useEffect(() => {
    if (!isReplayAiring) return;
    const heartbeat = window.setInterval(() => {
      void liveRelayRef.current?.updatePresentation(replayPresentationRef.current).catch((error) => {
        setCameraError(error instanceof Error ? error.message : 'Unable to refresh replay presentation state.');
      });
    }, 5_000);
    return () => window.clearInterval(heartbeat);
  }, [isReplayAiring]);

  useEffect(() => {
    const isEligibleLiveSource =
      canUseInstantReplay &&
      replayCaptureSupported &&
      broadcastConfig.streamStatus === 'LIVE' &&
      Boolean(activePreviewStream?.getVideoTracks().some((track) => track.readyState === 'live'));
    if (!isEligibleLiveSource || !activePreviewStream) {
      replayRecorderRef.current?.stop();
      replayRecorderRef.current = null;
      setReplayAvailableMs(0);
      if (canUseInstantReplay && broadcastConfig.streamStatus === 'LIVE' && !replayCaptureSupported) {
        setReplayBufferError('Instant replay is unavailable in this browser.');
      }
      return;
    }

    setReplayBufferError(null);
    const recorder = new RollingReplayRecorder(
      () => replayMetadataGetterRef.current(),
      (availableMs) => { if (replayRecorderRef.current === recorder) setReplayAvailableMs(availableMs); },
      (message) => { if (replayRecorderRef.current === recorder) setReplayBufferError(message); }
    );
    replayRecorderRef.current = recorder;
    void recorder.start(composeReplayMedia(activePreviewStream, liveAudioRef.current)).then((started) => {
      if (!started && replayRecorderRef.current === recorder) {
        replayRecorderRef.current = null;
      }
    });
    return () => {
      recorder.stop();
      if (replayRecorderRef.current === recorder) replayRecorderRef.current = null;
    };
  }, [
    activePreviewStream,
    broadcastConfig.streamStatus,
    canUseInstantReplay,
    replayCaptureSupported,
    replayAudioRevision
  ]);

  useEffect(() => {
    if (!replayClip) {
      setReplayClipUrl('');
      setReplayVideoReady(false);
      return;
    }
    const url = URL.createObjectURL(replayClip.blob);
    setReplayClipUrl(url);
    setReplayVideoReady(false);
    return () => URL.revokeObjectURL(url);
  }, [replayClip]);

  useEffect(() => {
    const video = replayVideoRef.current;
    if (!video || !replayClipUrl) return;
    video.pause();
    video.src = replayClipUrl;
    video.load();
  }, [replayClipUrl]);

  const handleCaptureReplay = useCallback(async () => {
    if (replayCaptureLockRef.current || !replayRecorderRef.current) return;
    replayCaptureLockRef.current = true;
    setReplayCapturePending(true);
    try {
      const recorder = replayRecorderRef.current;
      const clip = await recorder.capture(30_000);
      if (replayRecorderRef.current !== recorder) return;
      if (!clip) {
        setReplayBufferError('No replay footage is available yet.');
        return;
      }
      setReplayClip(clip);
      setReplayPreviewMetadata(clip.initialMetadata);
      setReplayClipSavedId(null);
      setReplayStartMs(clip.selectedStartMs);
      setReplayEndMs(clip.selectedEndMs);
      setReplaySpeed(1);
      setReplayPreviewPlaying(false);
    } finally {
      window.setTimeout(() => {
        replayCaptureLockRef.current = false;
        setReplayCapturePending(false);
      }, 700);
    }
  }, []);

  const handleReturnToLive = useCallback(() => {
    if (!replayAiringRef.current) return;
    playBroadcastSound('replay');
    replayAiringRef.current = false;
    replayVideoRef.current?.pause();
    const outgoing = replayOutputStreamRef.current;
    replayOutputStreamRef.current = null;
    setReplayOutputStream(null);
    setIsReplayAiring(false);
    setReplayPreviewPlaying(false);
    publishReplayPresentation({ mode: 'LIVE', speed: 1, metadata: null });
    if (activePreviewStream && liveRelayRef.current) {
      void liveRelayRef.current.updateStream(composeLiveMedia(activePreviewStream, liveAudioRef.current)).catch((error) => {
        setCameraError(error instanceof Error ? error.message : 'Unable to restore the live camera feed.');
      }).finally(() => {
        outgoing?.getTracks().forEach((track) => track.stop());
      });
    } else {
      outgoing?.getTracks().forEach((track) => track.stop());
    }
  }, [activePreviewStream, publishReplayPresentation, playBroadcastSound]);

  const handleAirReplay = useCallback(async () => {
    const video = replayVideoRef.current as (HTMLVideoElement & {
      captureStream?: () => MediaStream;
      mozCaptureStream?: () => MediaStream;
    }) | null;
    if (!video || !replayClip || !replayVideoReady || replayAiringRef.current) return;
    const captureStream = video.captureStream ?? video.mozCaptureStream;
    if (!captureStream) {
      setReplayBufferError('Replay broadcasting is unavailable in this browser.');
      return;
    }
    let output: MediaStream | null = null;
    let started = false;
    try {
      video.pause();
      video.playbackRate = replaySpeed;
      video.currentTime = replayStartMs / 1000;
      output = captureStream.call(video);
      if (!output.getVideoTracks().some((track) => track.readyState === 'live')) {
        throw new Error('The browser did not provide a playable replay video track.');
      }
      replayOutputStreamRef.current?.getTracks().forEach((track) => track.stop());
      replayOutputStreamRef.current = output;
      replayAiringRef.current = true;
      started = true;
      setReplayOutputStream(output);
      setIsReplayAiring(true);
      const metadata = getReplayMetadataAt(replayClip, replayStartMs);
      setReplayPreviewMetadata(metadata);
      publishReplayPresentation({ mode: 'REPLAY', speed: replaySpeed, metadata });
      const relay = liveRelayRef.current;
      if (!relay) throw new Error('The live broadcast relay is not connected. Reconnect before airing replay.');
      await video.play();
      if (!replayAiringRef.current || replayOutputStreamRef.current !== output) return;
      await relay.updateStream(output);
      playBroadcastSound('replay');
    } catch (error) {
      if (started && replayOutputStreamRef.current !== output) return;
      if (!started) output?.getTracks().forEach((track) => track.stop());
      handleReturnToLive();
      setReplayBufferError(error instanceof Error ? error.message : 'Unable to air the selected replay.');
    }
  }, [
    handleReturnToLive,
    publishReplayPresentation,
    playBroadcastSound,
    replayClip,
    replaySpeed,
    replayStartMs,
    replayVideoReady
  ]);

  const handleReplayTimeUpdate = useCallback(() => {
    const video = replayVideoRef.current;
    if (!video || !replayClip) return;
    const currentOffsetMs = video.currentTime * 1000;
    if (currentOffsetMs < replayStartMs) {
      video.currentTime = replayStartMs / 1000;
      return;
    }
    const metadata = getReplayMetadataAt(replayClip, currentOffsetMs);
    setReplayPreviewMetadata(metadata);
    if (currentOffsetMs >= replayEndMs) {
      video.pause();
      setReplayPreviewPlaying(false);
      if (replayAiringRef.current) handleReturnToLive();
      return;
    }
    if (isReplayAiring) {
      publishReplayPresentation({ mode: 'REPLAY', speed: replaySpeed, metadata });
    }
  }, [
    handleReturnToLive,
    isReplayAiring,
    publishReplayPresentation,
    replayClip,
    replayEndMs,
    replaySpeed,
    replayStartMs
  ]);
  const refreshSavedHighlights = useCallback(async () => {
    if (!currentUser?.id || !currentUser.email) {
      setSavedHighlights([]);
      return;
    }
    try {
      setSavedHighlights(await listLocalHighlights(currentUser.id));
      setReplayStorageError(null);
    } catch (error) {
      setReplayStorageError(error instanceof Error ? error.message : 'Unable to load local highlights.');
    }
  }, [currentUser?.email, currentUser?.id]);

  useEffect(() => {
    void refreshSavedHighlights();
  }, [refreshSavedHighlights]);

  useEffect(() => {
    const video = replayVideoRef.current;
    if (video) video.playbackRate = replaySpeed;
    if (isReplayAiring && replayClip) {
      publishReplayPresentation({
        mode: 'REPLAY',
        speed: replaySpeed,
        metadata: getReplayMetadataAt(replayClip, video?.currentTime ? video.currentTime * 1000 : replayStartMs)
      });
    }
  }, [isReplayAiring, publishReplayPresentation, replayClip, replaySpeed, replayStartMs]);

  const handleSaveReplayClip = useCallback(async () => {
    if (
      !replayClip ||
      !currentUser?.id ||
      !currentUser.email ||
      replaySavePending ||
      replayClipSavedId
    ) return;
    setReplaySavePending(true);
    try {
      const trimmed = await trimReplayClip(replayClip, replayStartMs, replayEndMs);
      const trimmedClip = createTrimmedReplayClip(replayClip, replayStartMs, replayEndMs, trimmed);
      const saved = await saveLocalHighlight(trimmedClip, currentUser.id, replaySpeed);
      setReplayClipSavedId(saved.id);
      await refreshSavedHighlights();
    } catch (error) {
      setReplayStorageError(error instanceof Error ? error.message : 'Unable to save this highlight locally.');
    } finally {
      setReplaySavePending(false);
    }
  }, [
    currentUser?.email,
    currentUser?.id,
    refreshSavedHighlights,
    replayClip,
    replayClipSavedId,
    replayEndMs,
    replaySavePending,
    replaySpeed,
    replayStartMs
  ]);

  const handleOpenSavedHighlight = useCallback((highlight: SavedLocalHighlight) => {
    const clip: ReplayClip = {
      id: highlight.id,
      blob: highlight.blob,
      mimeType: highlight.mimeType,
      capturedAt: highlight.capturedAt,
      durationMs: highlight.durationMs,
      selectedStartMs: highlight.selectedStartMs,
      selectedEndMs: highlight.selectedEndMs,
      initialMetadata: highlight.initialMetadata,
      snapshots: highlight.snapshots
    };
    setReplayClip(clip);
    setReplayPreviewMetadata(clip.initialMetadata);
    setReplayClipSavedId(highlight.id);
    setReplayStartMs(highlight.selectedStartMs);
    setReplayEndMs(highlight.selectedEndMs);
    setReplaySpeed(highlight.playbackSpeed);
    setReplayPreviewPlaying(false);
  }, []);

  const handleExportSavedHighlight = useCallback((highlight: SavedLocalHighlight) => {
    const url = URL.createObjectURL(highlight.blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${highlight.title.replace(/[^\w.-]+/g, '-')}.${highlight.mimeType.includes('mp4') ? 'mp4' : 'webm'}`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }, []);

  const handleRenameSavedHighlight = useCallback(async (highlight: SavedLocalHighlight) => {
    const title = window.prompt('Name this highlight', highlight.title);
    if (!title?.trim() || !currentUser?.id || !currentUser.email) return;
    try {
      await renameLocalHighlight(currentUser.id, highlight.id, title);
      await refreshSavedHighlights();
    } catch (error) {
      setReplayStorageError(error instanceof Error ? error.message : 'Unable to rename this highlight.');
    }
  }, [currentUser?.email, currentUser?.id, refreshSavedHighlights]);

  const handleDeleteSavedHighlight = useCallback(async (highlight: SavedLocalHighlight) => {
    if (!currentUser?.id || !currentUser.email || !window.confirm(`Permanently delete "${highlight.title}" from this device?`)) return;
    try {
      await deleteLocalHighlight(currentUser.id, highlight.id);
      await refreshSavedHighlights();
    } catch (error) {
      setReplayStorageError(error instanceof Error ? error.message : 'Unable to delete this highlight.');
    }
  }, [currentUser?.email, currentUser?.id, refreshSavedHighlights]);

  useEffect(() => () => {
    const outgoing = replayOutputStreamRef.current;
    const relay = liveRelayRef.current;
    const liveStream = replayLiveStreamRef.current;
    replayOutputStreamRef.current = null;
    replayAiringRef.current = false;
    if (!outgoing) return;
    if (!relay || !liveStream) {
      outgoing.getTracks().forEach((track) => track.stop());
      console.warn('Unable to restore the live feed after leaving the replay: the relay or camera is unavailable.');
      return;
    }
    void relay.updatePresentation({ mode: 'LIVE', speed: 1, metadata: null })
      .then(() => relay.updateStream(liveStream))
      .catch((error: unknown) => console.error('Unable to restore the live feed after leaving the replay.', error))
      .finally(() => outgoing.getTracks().forEach((track) => track.stop()));
  }, []);
  const connectedFeedCount = mappedConnectedCameraIds.length;
  const usbAndCaptureSources = useMemo(
    () => broadcastConfig.cameraList.filter((camera) => camera.type === 'USB' || camera.type === 'OBS'),
    [broadcastConfig.cameraList]
  );
  const canAccessBracketTab = true;
  const tableLimit = totalTables;
  const bracketRounds = useMemo(() => {
    const grouped = new Map<string, { round: number; stage: (typeof matches)[number]['stage']; matches: typeof matches }>();
    matches.forEach((match) => {
      const stage = match.stage ?? 'SINGLE';
      const key = `${stage}-${match.round}`;
      const group = grouped.get(key) ?? { round: match.round, stage: match.stage, matches: [] };
      group.matches.push(match);
      grouped.set(key, group);
    });
    const stageOrder = { WINNERS: 0, SINGLE: 1, LOSERS: 2, FINAL: 3, RESET_FINAL: 4 };
    return Array.from(grouped.values()).sort(
      (a, b) => (stageOrder[a.stage ?? 'SINGLE'] - stageOrder[b.stage ?? 'SINGLE']) || a.round - b.round
    ).map((group) => ({ ...group, matches: group.matches.slice().sort((a, b) => a.slot - b.slot) }));
  }, [matches]);
  const doubleEliminationBracketSize =
    currentTournament?.format === 'DOUBLE_ELIMINATION' && players.length >= 2
      ? 2 ** Math.ceil(Math.log2(players.length))
      : 0;
  const automaticByeCount = Math.max(0, doubleEliminationBracketSize - players.length);
  const competitiveMatches = matches.filter((match) => match.state !== 'BYE');
  const completedCompetitiveMatches = competitiveMatches.filter((match) => match.state === 'COMPLETE').length;
  const bracketProgressPercent =
    competitiveMatches.length > 0 ? Math.round((completedCompetitiveMatches / competitiveMatches.length) * 100) : 0;
  const activeProgressRound =
    currentTournament?.status === 'COMPLETED'
      ? bracketRounds[bracketRounds.length - 1]?.round ?? 0
      : competitiveMatches
          .filter((match) => match.state !== 'COMPLETE')
          .sort((a, b) => a.round - b.round || a.slot - b.slot)[0]?.round ?? bracketRounds[0]?.round ?? 0;
  const remainingMatches = useMemo(
    () => getTournamentMatchQueue(matches),
    [matches]
  );
  const carouselMatches = useMemo(
    () =>
      remainingMatches.length > 0
        ? remainingMatches
        : currentTournament?.status === 'COMPLETED'
          ? bracketRounds[bracketRounds.length - 1]?.matches.filter((match) => match.state !== 'BYE') ?? []
          : [],
    [bracketRounds, currentTournament?.status, remainingMatches]
  );
  const channelNamingConventionHelp = useMemo(() => getChannelNamingConventionHelp(), []);
  useEffect(() => {
    if (carouselMatches.length === 0) {
      if (activeBracketMatchId !== null) setActiveBracketMatchId(null);
      return;
    }
    if (!activeBracketMatchId || !carouselMatches.some((match) => match.id === activeBracketMatchId)) {
      setFocusedMatch(carouselMatches[0].id);
    }
  }, [activeBracketMatchId, carouselMatches, setFocusedMatch]);
  useEffect(() => {
    return () => matchCarouselScrollTracker.cancel();
  }, [matchCarouselScrollTracker]);
  useEffect(() => {
    if (isSupabaseConfigured) return;
    const latest = getBroadcastRuntimeConfig();
    const validChannel = allowedBroadcastChannels.some((channel) => channel.id === latest.channelId)
      ? latest.channelId
      : allowedBroadcastChannels[0]?.id ?? '';
    if (latest.channelId !== validChannel) {
      const normalized = { ...latest, channelId: validChannel };
      saveBroadcastRuntimeConfig(normalized);
      setBroadcastConfig(normalized);
      return;
    }
    setBroadcastConfig(latest);
  }, [allowedBroadcastChannels]);
  useEffect(() => {
    if (cameraInputMode === 'QR') {
      if (phoneCameraSessions.some((session) => session.cameraId === selectedPhoneCameraId && session.stream)) {
        setCameraConnectionState('CONNECTED');
      } else if (cameraConnectionState !== 'DISCONNECTED') {
        setCameraConnectionState('DISCONNECTED');
      }
      return;
    }

    if (cameraInputMode === 'NETWORK') {
      if (!canUseNetworkCamera) {
        setCameraInputMode(canUseUsbCamera ? 'USB' : 'QR');
        return;
      }
      const preferredNetworkCamera =
        broadcastConfig.cameraList.find((camera) => camera.id === broadcastConfig.cameraId && camera.type === 'NETWORK') ??
        broadcastConfig.cameraList.find((camera) => camera.type === 'NETWORK') ??
        null;
      if (preferredNetworkCamera) {
        setNetworkCameraName(preferredNetworkCamera.name);
        setNetworkCameraUrl(preferredNetworkCamera.streamUrl ?? '');
      }
      if (broadcastConfig.cameraId && broadcastConfig.cameraId !== 'remote-phone') {
        setCameraSourceId(broadcastConfig.cameraId);
      }
      if (activePreviewStream && (broadcastConfig.connectedCameraIds ?? []).includes(broadcastConfig.cameraId)) {
        setCameraConnectionState('CONNECTED');
      } else if (cameraConnectionState !== 'DISCONNECTED') {
        setCameraConnectionState('DISCONNECTED');
      }
      return;
    }

    if (cameraInputMode === 'USB') {
      const preferredCamera =
        broadcastConfig.cameraList.find((camera) => camera.id === broadcastConfig.cameraId && (camera.type === 'USB' || camera.type === 'OBS')) ??
        broadcastConfig.cameraList.find((camera) => camera.type === 'USB' || camera.type === 'OBS') ??
        broadcastConfig.cameraList[0];
      if (!preferredCamera) return;
      if (!cameraSourceId) setCameraSourceId(preferredCamera.id);
      if (activePreviewStream && broadcastConfig.cameraId === preferredCamera.id) {
        setCameraConnectionState('CONNECTED');
      } else if (cameraConnectionState !== 'DISCONNECTED') {
        setCameraConnectionState('DISCONNECTED');
      }
      return;
    }

    const preferredCamera =
      broadcastConfig.cameraList.find((camera) => camera.id === broadcastConfig.cameraId) ??
      broadcastConfig.cameraList.find((camera) => camera.type === 'USB' || camera.type === 'OBS') ??
      broadcastConfig.cameraList[0];
    if (!preferredCamera) return;
    if (!cameraSourceId) setCameraSourceId(preferredCamera.id);
    if (activePreviewStream && (broadcastConfig.connectedCameraIds ?? []).includes(preferredCamera.id)) {
      setCameraConnectionState('CONNECTED');
    } else if (cameraConnectionState !== 'DISCONNECTED') {
      setCameraConnectionState('DISCONNECTED');
    }
  }, [activePreviewStream, broadcastConfig.cameraId, broadcastConfig.cameraList, broadcastConfig.connectedCameraIds, cameraConnectionState, cameraInputMode, cameraSourceId, canUseNetworkCamera, canUseUsbCamera, phoneCameraSessions, selectedPhoneCameraId]);
  useEffect(() => {
    if (!canUseNetworkCamera && cameraInputMode === 'NETWORK') {
      setCameraInputMode(canUseUsbCamera ? 'USB' : 'QR');
    }
  }, [cameraInputMode, canUseNetworkCamera, canUseUsbCamera]);
  useEffect(() => {
    let cancelled = false;
    const qrEntries = phoneCameraSessions.map(async (session) => {
      const url = getAppRouteUrl(`/camera-link/${session.pairCode}`);
      const dataUrl = await QRCode.toDataURL(url, {
        width: 220,
        margin: 2,
        color: { dark: '#020617', light: '#ffffff' }
      });
      return [session.cameraId, dataUrl] as const;
    });
    void Promise.all(qrEntries).then((entries) => {
      if (!cancelled) setPhonePairQrDataUrls(Object.fromEntries(entries));
    }).catch((error: unknown) => {
      if (!cancelled) {
        setCameraError(error instanceof Error ? `Unable to generate phone camera QR codes: ${error.message}` : 'Unable to generate phone camera QR codes.');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [phoneCameraSessions]);
  const selectedCameraSource = useMemo<BroadcastCameraSource | null>(
    () =>
      cameraInputMode === 'QR'
        ? (() => {
            const phoneCamera = phoneCameraSessions.find((session) => session.cameraId === selectedPhoneCameraId);
            return {
              id: selectedPhoneCameraId,
              name: `Phone Camera ${Number(selectedPhoneCameraId.replace('remote-phone-', '')) || 1}`,
              type: 'WIFI' as const,
              connection: phoneCamera?.status === 'connected' ? 'Strong' as const : 'Medium' as const
            };
          })()
        : cameraInputMode === 'NETWORK'
          ? ({
              id: `network:${networkCameraUrl || networkCameraName}`,
              name: networkCameraName.trim() || 'Network Camera',
              type: 'NETWORK',
              connection: 'Medium',
              streamUrl: networkCameraUrl.trim()
            } as BroadcastCameraSource)
          : usbAndCaptureSources.find((camera) => camera.id === cameraSourceId) ??
            usbAndCaptureSources[0] ??
            null,
    [cameraInputMode, cameraSourceId, networkCameraName, networkCameraUrl, phoneCameraSessions, selectedPhoneCameraId, usbAndCaptureSources]
  );
  useEffect(() => {
    const video = previewVideoRef.current;
    if (!video) return;
    if (activePreviewStream) {
      if (video.srcObject !== activePreviewStream) {
        video.srcObject = activePreviewStream;
        hostPreviewAttachSequenceRef.current += 1;
        reportHostConnectionEvent(
          'host-preview-attached',
          `Attached broadcast preview stream #${hostPreviewAttachSequenceRef.current}; tracks=${activePreviewStream.getTracks().length}; ${describeHostPeerState(pairPeerRef.current)}`,
          'INFO'
        );
      }
      void video.play()
        .then(() => {
          reportHostConnectionEvent(
            'host-preview-played',
            `Broadcast preview playback started; readyState=${video.readyState}; muted=${video.muted}; playsInline=${video.playsInline}; ${describeHostPeerState(pairPeerRef.current)}`,
            'INFO'
          );
        })
        .catch((error) => {
          reportHostConnectionEvent(
            'host-preview-play-failed',
            error instanceof Error
              ? `Broadcast preview playback failed: ${error.message}; ${describeHostPeerState(pairPeerRef.current)}`
              : `Broadcast preview playback failed; ${describeHostPeerState(pairPeerRef.current)}`,
            'WARN'
          );
        });
      return;
    }
    if (cameraInputMode === 'NETWORK' && selectedCameraSource?.streamUrl) {
      if (video.src !== selectedCameraSource.streamUrl) {
        video.srcObject = null;
        video.src = selectedCameraSource.streamUrl;
        video.load();
      }
      void video.play().catch((error) => {
        setCameraError(error instanceof Error ? `Network camera preview failed: ${error.message}` : 'Network camera preview could not start.');
      });
      return;
    }
    video.srcObject = null;
    video.removeAttribute('src');
    video.load();
  }, [
    activePreviewStream,
    cameraInputMode,
    describeHostPeerState,
    reportHostConnectionEvent,
    selectedCameraSource?.streamUrl,
    workflowTab
  ]);

  const activeCameraTable =
    selectedCameraSource && broadcastConfig.cameraTableMap
      ? broadcastConfig.cameraTableMap[selectedCameraSource.id] ?? null
      : null;
  const buildBroadcastPublication = useCallback((statusOverride?: BroadcastStatus) => {
    if (!currentTournament?.id) return null;
    const selectedChannel =
      selectedBroadcastChannel ??
      allowedBroadcastChannels.find((channel) => channel.id === broadcastConfig.channelId) ??
      null;
    if (!selectedChannel) return null;

    const status = statusOverride ?? broadcastConfig.streamStatus;
    const activeMatch = getBroadcastTableMatch(actionableMatches, activeCameraTable, tableAssignments);
    const nextMatch = activeCameraTable && !activeMatch ? getNextBroadcastMatch(schedulableMatches, tableAssignments) : null;
    const displayedMatch = activeMatch ?? nextMatch;
    const isComingSoon = status === 'UP_NEXT';
    const tableLabel = activeCameraTable ? `Table ${activeCameraTable}` : 'Table pending';
    const roundLabel = isComingSoon
      ? 'Coming Soon'
      : displayedMatch
        ? `${nextMatch ? 'Up next • ' : ''}Round ${displayedMatch.round} • Match ${displayedMatch.slot + 1}`
        : tableLabel;
    const streamUrl = selectedCameraSource?.streamUrl?.trim() || undefined;
    const resolved = channelResolution?.key === channelResolutionKey ? channelResolution.channel : null;
    const channelNumber = resolved?.channelId === selectedChannel.id ? resolved.channelNumber
      : padChannelNumberForDisplay(selectedChannel.number);
    const publicationPlayers = getBroadcastMatchPlayers(displayedMatch, players);
    return {
      channelId: selectedChannel.id,
      channelNumber,
      channelName: selectedChannel.entityName,
      tournamentId: currentTournament.id,
      tournamentName: currentTournament.name || 'Tournament stream',
      status,
      now: isComingSoon ? 'Coming Soon' : currentTournament.name || 'Tournament stream',
      next: activeMatch ? `Round ${activeMatch.round}` : `Coverage ${tableLabel}`,
      venue: currentTournament.venueName || currentTournament.location || selectedChannel.entityName || 'Promethean Venue',
      location: getTournamentCityState(currentTournament) || currentTournament.location || currentTournament.venueName || 'Local Event',
      format: currentTournament.gameFormat || formatLabel(currentTournament.format),
      round: roundLabel,
      players: publicationPlayers,
      raceTo: getBroadcastMatchRaceTo(displayedMatch, currentTournament),
      cameraId: selectedCameraSource?.id ?? '',
      cameraName: selectedCameraSource?.name ?? 'Camera',
      cameraType: selectedCameraSource?.type ?? 'WIFI',
      streamUrl,
      tableNumber: activeCameraTable ?? null,
      overlayConfig: createBroadcastPublicationOverlayConfig(broadcastConfig, accessTier),
      updatedAt: new Date().toISOString()
    };
  }, [
    accessTier,
    activeCameraTable,
    actionableMatches,
    allowedBroadcastChannels,
    broadcastConfig,
    channelResolution,
    channelResolutionKey,
    currentTournament,
    players,
    selectedBroadcastChannel,
    selectedCameraSource,
    schedulableMatches,
    tableAssignments
  ]);

  const previewPublication = useMemo(() => buildBroadcastPublication(), [buildBroadcastPublication]);
  const previewOverlayFrames = useMemo(
    () => getBroadcastOverlayFrames(previewPublication),
    [previewPublication]
  );
  const activePreviewOverlay = previewOverlayFrames[0] ?? null;
  const activePreviewOverlayRef = useRef(activePreviewOverlay);
  activePreviewOverlayRef.current = activePreviewOverlay;
  const [previewAspectRatio, setPreviewAspectRatio] = useState(() =>
    typeof window !== 'undefined' && window.innerWidth <= 640 ? 16 / 10 : 16 / 7
  );
  const [previewStageWidth, setPreviewStageWidth] = useState(800);
  const [previewViewportWidth, setPreviewViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 800
  );
  useEffect(() => {
    const updateRatio = () => {
      setPreviewAspectRatio(window.innerWidth <= 640 ? 16 / 10 : 16 / 7);
      setPreviewViewportWidth(window.innerWidth);
    };
    window.addEventListener('resize', updateRatio);
    return () => window.removeEventListener('resize', updateRatio);
  }, []);
  useEffect(() => {
    const stage = previewStageRef.current;
    if (!stage) return;
    const updateWidth = () => {
      if (stage.clientWidth > 0) setPreviewStageWidth(stage.clientWidth);
    };
    updateWidth();
    window.addEventListener('resize', updateWidth);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateWidth);
    observer?.observe(stage);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateWidth);
    };
  }, [isPayingMember, workflowTab]);

  useEffect(() => {
    phoneCameraSessions.forEach((session) => session.setPreviewState({
      aspectRatio: previewAspectRatio,
      stageWidth: previewStageWidth,
      viewportWidth: previewViewportWidth,
      frame: workflowTab === 'BROADCAST' && previewVideoActive ? activePreviewOverlay : null,
      tdLogos: workflowTab === 'BROADCAST' ? tdLogos : null,
      isSelected: selectedCameraSource?.id === session.cameraId,
      available: workflowTab === 'BROADCAST'
    }));
  }, [activePreviewOverlay, phoneCameraSessions, previewAspectRatio, previewStageWidth, previewVideoActive, previewViewportWidth, selectedCameraSource?.id, tdLogos, workflowTab]);

  useEffect(() => () => {
    getRemotePhoneCameraSessions().forEach((session) => session.setPreviewState({
      aspectRatio: 16 / 7,
      stageWidth: 800,
      viewportWidth: 800,
      frame: null,
      isSelected: false,
      available: false
    }));
  }, []);

  useEffect(() => {
    const relay = liveRelayRef.current;
    if (!relay) return;
    void relay.updateOverlay(activePreviewOverlay).catch((error: unknown) => {
      setCameraError(error instanceof Error ? error.message : 'Unable to update the TDTV match overlay.');
    });
  }, [activePreviewOverlay]);

  useEffect(() => {
    if (!currentTournament?.id) return;
    const publication = buildBroadcastPublication();
    if (!publication) return;
    const existing = getOwnedTdtvBroadcastByTournamentId(currentTournament.id);
    if (broadcastConfig.streamStatus === 'LIVE' && existing?.channelId === publication.channelId &&
      existing.relaySessionId === hostRelaySessionId && hostRelaySessionId && activePreviewStream) {
      publishBroadcastLiveStream(publication.channelId, isReplayAiring && replayOutputStream
        ? replayOutputStream : composeLiveMedia(activePreviewStream, liveAudioRef.current));
    } else {
      clearPublishedBroadcastLiveStream(publication.channelId);
    }
  }, [activePreviewStream, broadcastConfig.streamStatus, buildBroadcastPublication, currentTournament?.id, hostRelaySessionId, isReplayAiring, replayOutputStream]);

  useEffect(() => {
    if (broadcastConfig.streamStatus !== 'LIVE') {
      previousLiveCameraRef.current = '';
      return;
    }
    if (isReplayAiring) return;
    const nextTrackId = activePreviewStream?.getVideoTracks().find((track) => track.readyState === 'live')?.id ?? '';
    if (nextTrackId && previousLiveCameraRef.current && nextTrackId !== previousLiveCameraRef.current) {
      playBroadcastSound('camera');
    }
    if (nextTrackId) previousLiveCameraRef.current = nextTrackId;
  }, [activePreviewStream, broadcastConfig.streamStatus, isReplayAiring, playBroadcastSound]);

  useEffect(() => {
    const activeChannelId = selectedBroadcastChannel?.id ?? '';
    const outgoingStream = isReplayAiring && replayOutputStream
      ? replayOutputStream
      : activePreviewStream ? composeLiveMedia(activePreviewStream, liveAudioRef.current) : null;
    const hasLiveVideoTrack = Boolean(
      outgoingStream?.getVideoTracks().some((track) => track.readyState === 'live')
    );
    const shouldRelayLiveFeed =
      broadcastConfig.streamStatus === 'LIVE' &&
      activeChannelId.length > 0 &&
      currentTdtvPublication?.status === 'LIVE' &&
      currentTdtvPublication.channelId === activeChannelId &&
      Boolean(currentTdtvPublication.relaySessionId) &&
      currentTdtvPublication.relaySessionId === hostRelaySessionId;

    const relayMatchesPublication = liveRelayRef.current?.channelId === activeChannelId &&
      liveRelayRef.current.broadcastId === currentTdtvPublication?.broadcastId &&
      liveRelayRef.current.relaySessionId === currentTdtvPublication?.relaySessionId;
    if (!shouldRelayLiveFeed || (liveRelayRef.current && !relayMatchesPublication)) {
      if (liveRelayRef.current) {
        void closeBroadcastRelay(liveRelayRef.current);
        liveRelayRef.current = null;
      }
    }
    if (!shouldRelayLiveFeed || !outgoingStream || !hasLiveVideoTrack || !currentTdtvPublication) {
      return;
    }

    let cancelled = false;
    let retryTimer: number | null = null;
    let unsubscribeHealth: (() => void) | undefined;
    const scheduleRelayRetry = () => {
      if (!cancelled && retryTimer === null) {
        retryTimer = window.setTimeout(() => setRelayRetryVersion((version) => version + 1), 5000);
      }
    };

    if (liveRelayRef.current?.channelId === activeChannelId &&
      liveRelayRef.current.broadcastId === currentTdtvPublication.broadcastId &&
      liveRelayRef.current.relaySessionId === currentTdtvPublication.relaySessionId) {
      unsubscribeHealth = liveRelayRef.current.subscribeHealth(setRelayHealth);
      void liveRelayRef.current.updateStream(outgoingStream).then(() => {
        reconcileBroadcastHeartbeat(currentTdtvPublication.channelId, currentTdtvPublication.broadcastId);
      }).catch((error) => {
        setCameraError(error instanceof Error ? error.message : 'Unable to update the TDTV media source.');
      });
      return () => { unsubscribeHealth?.(); };
    }

    void (async () => {
      try {
        if (liveRelayRef.current) {
          await closeBroadcastRelay(liveRelayRef.current);
          liveRelayRef.current = null;
        }
        let connectedRelay: HostChannelRelay | null = null;
        const relay = await openBroadcastRelay(currentTdtvPublication, outgoingStream, (message) => {
          setCameraError(message);
        }, () => {
          if (connectedRelay && liveRelayRef.current === connectedRelay) {
            liveRelayRef.current = null;
            setRelayRetryVersion((version) => version + 1);
          }
        });
        connectedRelay = relay;
        if (cancelled) {
          await closeBroadcastRelay(relay);
          return;
        }
        liveRelayRef.current = relay;
        unsubscribeHealth = relay.subscribeHealth(setRelayHealth);
        const latestCamera = liveCameraRef.current;
        if (!replayAiringRef.current && latestCamera) {
          await relay.updateStream(composeLiveMedia(latestCamera, liveAudioRef.current));
        }
        await relay.updatePresentation(replayPresentationRef.current);
        await relay.updateOverlay(activePreviewOverlayRef.current);
      } catch (error) {
        if (!cancelled) {
          setCameraError(error instanceof Error ? error.message : 'Unable to relay live stream to TDTV viewers.');
          scheduleRelayRetry();
        }
      }
    })();

    return () => {
      cancelled = true;
      unsubscribeHealth?.();
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [
    activePreviewStream,
    closeBroadcastRelay,
    broadcastConfig.streamStatus,
    currentTdtvPublication,
    hostRelaySessionId,
    isReplayAiring,
    openBroadcastRelay,
    replayOutputStream,
    relayRetryVersion,
    selectedBroadcastChannel?.id
  ]);

  const previewSelectedSource = useCallback(async () => {
    if (cameraInputMode === 'QR' || !selectedCameraSource) return;
    if (cameraConnectionState === 'CONNECTED' && activeCameraStreamRef.current && previewVideoRef.current) return;
    setPreviewVideoActive(false);

    const attachAndPlayPreview = async (video: HTMLVideoElement, stream: MediaStream | string) => {
      video.srcObject = stream instanceof MediaStream ? stream : null;
      if (typeof stream === 'string') {
        video.src = stream;
      }
      video.muted = true;
      video.playsInline = true;
      video.load();

      try {
        await video.play();
        setCameraError(null);
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'browser policy blocked autoplay';
        setCameraError('Camera connected, but the browser blocked autoplay for the preview. Click the preview or re-trigger the connection to start playback.');
        setCameraStatusNote(`Preview connected for ${selectedCameraSource.name}; autoplay blocked: ${detail}`);
      }
    };

    if (cameraInputMode === 'NETWORK' && selectedCameraSource.streamUrl) {
      try {
        if (previewVideoRef.current) {
          await attachAndPlayPreview(previewVideoRef.current, selectedCameraSource.streamUrl);
        }
        setCameraError(null);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unable to load network preview.';
        setCameraError(`Network camera preview failed: ${message}`);
        setCameraStatusNote('Preview failed to load for the network source.');
      }
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera APIs are unavailable in this browser. Use a supported browser with camera permissions enabled.');
      setCameraStatusNote('Camera preview blocked: browser API unavailable.');
      return;
    }

    try {
      const stream = await requestLocalBroadcastMedia({ cameraId: selectedCameraSource.id, audio: false });
      activeCameraStreamRef.current = stream;
      broadcastHostSession.stream = stream;
      setActivePreviewStream(stream);
      if (previewVideoRef.current) {
        await attachAndPlayPreview(previewVideoRef.current, stream);
      }
      setCameraStatusNote(`Preview ready for ${selectedCameraSource.name}.`);
    } catch (error) {
      const message =
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'camera permission was denied in the browser'
          : error instanceof DOMException && error.name === 'NotFoundError'
            ? 'the selected camera source was not found or is disconnected'
            : error instanceof DOMException && error.name === 'NotReadableError'
              ? 'the camera is already in use by another app or process'
              : error instanceof Error
                ? error.message
                : 'unknown camera access failure';
      setCameraError(`USB camera preview failed: ${message}`);
      setCameraStatusNote(`Preview unavailable for ${selectedCameraSource.name}.`);
      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = null;
      }
    }
  }, [cameraConnectionState, cameraInputMode, selectedCameraSource]);

  useEffect(() => {
    if (workflowTab !== 'BROADCAST' || !selectedCameraSource) return;
    if (cameraConnectionState === 'CONNECTED') return;
    void previewSelectedSource();
  }, [cameraConnectionState, previewSelectedSource, selectedCameraSource, workflowTab]);

  useEffect(() => {
    if (!selectedCameraSource) return;
    if (cameraInputMode === 'QR') return;
    if (broadcastConfig.streamStatus === 'STANDBY') return;
    if (cameraConnectionState === 'CONNECTED') return;
    void previewSelectedSource();
  }, [broadcastConfig.streamStatus, cameraConnectionState, cameraInputMode, previewSelectedSource, selectedCameraSource]);

  useEffect(() => {
    if (!id || currentTournament.id !== id) return;
    if (!isPayingMember || currentUser.id === 'guest-user') {
      stopTournamentCameraPresence();
      return;
    }
    updateTournamentCameraPresence(id, currentUser.id, {
      connectedIds: connectedCameraIds,
      selectedId: selectedCameraSource?.id ?? '',
      activeStream: cameraInputMode === 'NETWORK' ? null : activePreviewStream,
      networkPlaying: cameraInputMode === 'NETWORK' && workflowTab === 'BROADCAST' && previewVideoActive
    });
  }, [id, currentTournament.id, currentUser.id, isPayingMember, connectedCameraIds, selectedCameraSource?.id, activePreviewStream, cameraInputMode, workflowTab, previewVideoActive, phoneCameraSessions]);

  useEffect(() => () => {
    if (id) clearTournamentNetworkCameraPresence(id);
  }, [id]);

  useEffect(() => {
    if (workflowTab !== 'BROADCAST') setPreviewVideoActive(false);
  }, [workflowTab]);

  const hasEligibleBroadcastChannel = Boolean(
    selectedBroadcastChannel &&
      (isSupabaseConfigured || allowedBroadcastChannels.some((channel) => channel.id === selectedBroadcastChannel.id))
  );
  const hasLivePreviewTrack = Boolean(activePreviewStream?.getVideoTracks().some((track) => track.readyState === 'live'));
  const hasConnectedCameraFeed =
    (hasLivePreviewTrack || (cameraInputMode === 'NETWORK' && previewVideoActive)) &&
    Boolean(selectedCameraSource?.id) &&
    Boolean(selectedCameraSource?.id && (broadcastConfig.cameraTableMap?.[selectedCameraSource.id] ?? 0) > 0);
  const hasMappedCameraTable = Boolean(selectedCameraSource?.id && (broadcastConfig.cameraTableMap?.[selectedCameraSource.id] ?? 0) > 0);
  const broadcastReadinessChecklist = [
    { id: 'camera', label: 'Camera feed connected', ready: hasConnectedCameraFeed },
    { id: 'table', label: 'Camera mapped to a table', ready: hasMappedCameraTable },
    { id: 'channel', label: 'Eligible TDTV channel assigned', ready: hasEligibleBroadcastChannel }
  ];
  const canGoLive = broadcastReadinessChecklist.every((item) => item.ready);
  const connectedCameraSources = connectedCameraIds
    .map((cameraId) => {
      if (cameraId.startsWith('remote-phone')) {
        const index = Number(cameraId.replace('remote-phone-', '')) || 1;
        return { id: cameraId, name: `Phone Camera ${index}`, type: 'WIFI' as const };
      }
      const found = broadcastConfig.cameraList.find((camera) => camera.id === cameraId);
      return found ? { id: found.id, name: found.name, type: found.type } : null;
    })
    .filter((camera): camera is { id: string; name: string; type: 'WIFI' | 'USB' | 'OBS' | 'NETWORK' } => Boolean(camera));

  const completedMatches = matches
    .filter((match) => match.state === 'COMPLETE' && typeof match.round === 'number')
    .sort((a, b) => b.round - a.round);
  const finalMatch = currentTournament.format === 'DOUBLE_ELIMINATION'
    ? completedMatches.find((match) => match.stage === 'RESET_FINAL') ??
      completedMatches.find((match) => match.stage === 'FINAL') ?? null
    : completedMatches[0] ?? null;
  const championId = finalMatch?.winnerId ?? null;
  const runnerUpId = finalMatch?.loserId ?? null;

  const loserRound = new Map(matches.filter((match) =>
    match.state === 'COMPLETE' && match.loserId && match.id !== finalMatch?.id &&
    (currentTournament.format === 'DOUBLE_ELIMINATION' ? match.stage === 'LOSERS' : currentTournament.format === 'SINGLE_ELIMINATION'))
    .map((match) => [match.loserId!, match.round]));
  const rankedPlayers = players.slice().sort((a, b) => {
    if (currentTournament.format === 'DOUBLE_ELIMINATION' || currentTournament.format === 'SINGLE_ELIMINATION') {
      const difference = (loserRound.get(b.id) ?? -1) - (loserRound.get(a.id) ?? -1);
      if (difference) return difference;
    }
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (a.losses !== b.losses) return a.losses - b.losses;
    return a.seed - b.seed;
  });

  const orderedLeaderboard = [
    ...(championId ? [championId] : []),
    ...(runnerUpId && runnerUpId !== championId ? [runnerUpId] : []),
    ...rankedPlayers
      .map((player) => player.id)
      .filter((playerId) => playerId !== championId && playerId !== runnerUpId)
  ];

  const actualLoserGroups = Array.from(loserRound.values()).reduce((groups, round) => {
    groups.set(round, (groups.get(round) ?? 0) + 1);
    return groups;
  }, new Map<number, number>());
  const actualGroupSizes = [1, 1, ...Array.from(actualLoserGroups.entries())
    .sort(([a], [b]) => b - a).map(([, count]) => count)];
  const payoutGroupsMatchResults =
    (currentTournament.format === 'DOUBLE_ELIMINATION' || currentTournament.format === 'SINGLE_ELIMINATION') &&
    savedPayoutCalculation.calculation?.ok === true &&
    savedPayoutCalculation.calculation.groups.every((group, index) => group.recipients === actualGroupSizes[index]);
  const payoutLeaderboard = (payoutGroupsMatchResults ? orderedLeaderboard : [])
    .slice(0, paidOutSlots)
    .map((playerId, index) => {
      const player = players.find((p) => p.id === playerId);
      const payout = payouts.find((row) => row.position === index + 1);
      return {
        position: index + 1,
        displayName: player?.displayName ?? 'Unknown player',
        wins: player?.wins ?? 0,
        losses: player?.losses ?? 0,
        payout: payout?.amount ?? 0
      };
    });

  const sortedByEntry = useMemo(
    () => players.slice().sort((a, b) => (a.entryOrder ?? a.seed) - (b.entryOrder ?? b.seed)),
    [players]
  );
  const entryOrderIds = useMemo(() => sortedByEntry.map((player) => player.id), [sortedByEntry]);
  const savedSeedIds = useMemo(() => players.slice().sort((a, b) => a.seed - b.seed).map((player) => player.id), [players]);

  const normalizeManualSeedIds = useCallback((candidateIds: string[]) => {
    const validIds = candidateIds.filter((playerId) => entryOrderIds.includes(playerId));
    const missingIds = entryOrderIds.filter((playerId) => !validIds.includes(playerId));
    return [...validIds, ...missingIds];
  }, [entryOrderIds]);

  useEffect(() => {
    setManualOrder((prev) => normalizeManualSeedIds(prev));
    setManualSeedDraftOrder((prev) => normalizeManualSeedIds(prev));
  }, [normalizeManualSeedIds]);

  useEffect(() => {
    if (currentTournament?.seedingMethod !== 'MANUAL') return;
    const normalizedSeedIds = normalizeManualSeedIds(savedSeedIds);
    setManualOrder(normalizedSeedIds);
    setManualSeedDraftOrder(normalizedSeedIds);
  }, [currentTournament?.id, currentTournament?.seedingMethod, normalizeManualSeedIds, savedSeedIds]);

  useEffect(() => {
    const unresolvedIds = players
      .filter((player) => player.identityMode === 'UNRESOLVED')
      .map((player) => player.id);
    setIdentityPromptOpenByPlayerId((current) => {
      const next = { ...current };
      unresolvedIds.forEach((playerId) => {
        if (typeof next[playerId] !== 'boolean') {
          next[playerId] = true;
        }
      });
      return next;
    });
  }, [players]);

  const rosterDisplayIds = entryOrderIds;
  const seedingPreviewIds = useMemo(() => {
    if (currentTournament?.bracketGenerated) return savedSeedIds;

    if (seedingMode === 'ALPHABETICAL') {
      return players
        .slice()
        .sort((a, b) => a.displayName.localeCompare(b.displayName))
        .map((player) => player.id);
    }

    if (seedingMode === 'RANDOM') {
      const ids = [...entryOrderIds];
      for (let i = ids.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      return ids;
    }

    if (seedingMode === 'MANUAL') {
      return normalizeManualSeedIds(manualOrder);
    }

    return entryOrderIds;
  }, [currentTournament?.bracketGenerated, entryOrderIds, manualOrder, normalizeManualSeedIds, players, savedSeedIds, seedingMode]);

  const movePlayerWithinOrder = (order: string[], playerId: string, direction: -1 | 1) => {
    const index = order.indexOf(playerId);
    if (index < 0) return order;
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= order.length) return order;
    const copy = [...order];
    [copy[index], copy[nextIndex]] = [copy[nextIndex], copy[index]];
    return copy;
  };

  const moveManualSeedDraftPlayer = (playerId: string, direction: -1 | 1) => {
    setManualSeedDraftOrder((prev) => movePlayerWithinOrder(prev, playerId, direction));
  };

  const insertManualSeedBefore = (movingPlayerId: string, targetPlayerId: string) => {
    if (!movingPlayerId || movingPlayerId === targetPlayerId) return;
    setManualSeedDraftOrder((prev) => {
      const withoutMoving = prev.filter((playerId) => playerId !== movingPlayerId);
      const targetIndex = withoutMoving.indexOf(targetPlayerId);
      if (targetIndex < 0) return prev;
      withoutMoving.splice(targetIndex, 0, movingPlayerId);
      return withoutMoving;
    });
  };

  const openManualSeedModal = () => {
    setManualSeedDraftOrder(normalizeManualSeedIds(manualOrder));
    setDraggingManualSeedId(null);
    setIsManualSeedModalOpen(true);
  };

  const handleSeedingModeChange = (nextMode: TournamentSeedMode) => {
    if (currentTournament.bracketGenerated) return;

    setSeedingMode(nextMode);
    updateTournament(currentTournament.id, { seedingMethod: nextMode });

    if (nextMode === 'MANUAL') {
      setManualSeedDraftOrder(normalizeManualSeedIds(manualOrder));
      setDraggingManualSeedId(null);
      setIsManualSeedModalOpen(true);
    }
  };

  const handleSaveManualSeedOrder = () => {
    const nextOrder = normalizeManualSeedIds(manualSeedDraftOrder);
    setManualOrder(nextOrder);
    setSeedingMode('MANUAL');
    updateTournament(currentTournament.id, { seedingMethod: 'MANUAL' });
    setDraggingManualSeedId(null);
    setIsManualSeedModalOpen(false);
  };

  const handleAddPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlayerName.trim();
    const email = newPlayerEmail.trim().toLowerCase();
    setPlayerRegistrationError('');
    setPlayerRegistrationNotice('');
    if (!trimmed) return;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setPlayerRegistrationError('Enter a valid email address or leave it blank for an anonymous player.');
      return;
    }
    if (hasRosterName(players.map((player) => player.displayName), trimmed)) {
      setDuplicatePlayerName(true);
      return;
    }
    if (currentTournament.bracketGenerated && !lateByeId) {
      setPlayerRegistrationError('Select an available BYE before adding a late entrant.');
      return;
    }
    if (addPlayer(currentTournament.id, trimmed, currentTournament.bracketGenerated ? lateByeId : undefined)) {
      setLateByeId('');
      const addedPlayer = useTournamentStore.getState().currentTournament?.players
        .find((player) => player.displayName === trimmed);
      setNewPlayerName('');
      setNewPlayerEmail('');
      setDuplicatePlayerName(false);
      if (addedPlayer && !email) {
        const updatedPlayers = useTournamentStore.getState().currentTournament?.players.map((player) =>
          player.id === addedPlayer.id
            ? { ...player, identityMode: 'LOCAL_ONLY' as const, universalProfileId: null }
            : player
        );
        if (updatedPlayers) updateTournament(currentTournament.id, { players: updatedPlayers });
        setPlayerRegistrationNotice(`${trimmed} was added as an anonymous local-only player.`);
      } else if (addedPlayer) {
        try {
          const profile = createUniversalPlayerProfile(trimmed);
          const result = await registerTournamentPlayer({
            tournamentId: currentTournament.id,
            playerId: addedPlayer.id,
            displayName: trimmed,
            email,
            universalProfileId: profile.id
          });
          const updatedPlayers = useTournamentStore.getState().currentTournament?.players.map((player) =>
            player.id === addedPlayer.id
              ? {
                  ...player,
                  identityMode: 'LINKED' as const,
                  universalProfileId: profile.id,
                  email,
                  accountStatus: result.status,
                  accountUserId: result.userId
                }
              : player
          );
          if (updatedPlayers) updateTournament(currentTournament.id, { players: updatedPlayers });
          setPlayerRegistrationNotice(
            result.status === 'LINKED'
              ? `${trimmed} was linked to an existing player account.`
              : `A verification invitation was sent to ${email}.`
          );
        } catch (failure) {
          const message = failure instanceof Error ? failure.message : 'Unable to register the player account.';
          setPlayerRegistrationError(`${trimmed} was added to the roster, but account registration failed: ${message}${canUsePlayerIdentity ? ' Use Set ID to retry.' : ''}`);
        }
      }
    }
  };

  const handleAddNumberedPlayer = async () => {
    const email = newPlayerEmail.trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setPlayerRegistrationError('Enter a valid email address or leave it blank for an anonymous player.');
      return;
    }
    const name = getNumberedRosterName(players.map((player) => player.displayName), newPlayerName);
    if (currentTournament.bracketGenerated && !lateByeId) {
      setPlayerRegistrationError('Select an available BYE before adding a late entrant.');
      return;
    }
    if (addPlayer(currentTournament.id, name, currentTournament.bracketGenerated ? lateByeId : undefined)) {
      setLateByeId('');
      const addedPlayer = useTournamentStore.getState().currentTournament?.players
        .find((player) => player.displayName === name);
      setNewPlayerName('');
      setNewPlayerEmail('');
      setDuplicatePlayerName(false);
      if (addedPlayer && !email) {
        const updatedPlayers = useTournamentStore.getState().currentTournament?.players.map((player) =>
          player.id === addedPlayer.id
            ? { ...player, identityMode: 'LOCAL_ONLY' as const, universalProfileId: null }
            : player
        );
        if (updatedPlayers) updateTournament(currentTournament.id, { players: updatedPlayers });
        setPlayerRegistrationNotice(`${name} was added as an anonymous local-only player.`);
      } else if (addedPlayer) {
        try {
          const profile = createUniversalPlayerProfile(name);
          const result = await registerTournamentPlayer({
            tournamentId: currentTournament.id,
            playerId: addedPlayer.id,
            displayName: name,
            email,
            universalProfileId: profile.id
          });
          const updatedPlayers = useTournamentStore.getState().currentTournament?.players.map((player) =>
            player.id === addedPlayer.id
              ? { ...player, identityMode: 'LINKED' as const, universalProfileId: profile.id, email, accountStatus: result.status, accountUserId: result.userId }
              : player
          );
          if (updatedPlayers) updateTournament(currentTournament.id, { players: updatedPlayers });
          setPlayerRegistrationNotice(result.status === 'LINKED'
            ? `${name} was linked to an existing player account.`
            : `A verification invitation was sent to ${email}.`);
        } catch (failure) {
          const message = failure instanceof Error ? failure.message : 'Unable to register the player account.';
          setPlayerRegistrationError(`${name} was added to the roster, but account registration failed: ${message}${canUsePlayerIdentity ? ' Use Set ID to retry.' : ''}`);
        }
      }
    }
  };

  const handleCreateBracket = () => {
    if (players.length < 2) {
      alert('Need at least 2 players');
      return;
    }
    reorderPlayers(currentTournament.id, seedingPreviewIds, seedingMode);
    generateBracket(currentTournament.id);
    setWorkflowTab('BRACKET');
  };

  const handleCompleteMatch = (matchId: string, winnerId: string) => {
    if (!matchId || !winnerId) return;
    const match = matches.find((entry) => entry.id === matchId);
    const winner = players.find((player) => player.id === winnerId);
    const confirmed = window.confirm(
      `Confirm winner${winner?.displayName ? `: ${winner.displayName}` : ''} for Round ${match?.round ?? '-'} Match ${(match?.slot ?? 0) + 1}` +
        `${match && currentTournament.format !== 'CHIP_TOURNAMENT' ? ` (Race to ${getMatchRaceTo(currentTournament, match)})` : ''}?\n\n` +
        'This updates the bracket and cannot be undone automatically.'
    );
    if (!confirmed) return;
    completeMatch(currentTournament.id, matchId, winnerId);
  };

  const handleApplyPayoutOverride = () => {
    setPayoutSaveNotice('');
    const maxPayoutSlots = Math.max(1, Math.min(players.length || 1, getTournamentPayoutPositionLimit(accessTier) ?? Infinity));
    const nextPositions = Math.max(1, Math.min(maxPayoutSlots, Number(payoutPositionsInput) || 1));
    if (nextPositions === currentTournament.payoutPositions) return;

    if (currentTournament.status === 'ACTIVE') {
      const confirmed = window.confirm(
        `Override payout structure from top ${currentTournament.payoutPositions} to top ${nextPositions} while tournament is active?\n\n` +
          'This is strongly discouraged unless discussed with players beforehand. Bracket results stay unchanged.'
      );
      if (!confirmed) return;
    }

    const defaultShares = buildDefaultPayoutPercentages(nextPositions);
    setPayoutShareDraft(defaultShares);
    updateTournament(currentTournament.id, {
      payoutPositions: nextPositions,
      payoutPercentages: defaultShares
    });
  };

  const updateShareAtIndex = (index: number, requestedPercent: number) => {
    setPayoutSaveNotice('');
    setPayoutShareDraft((current) => {
      if (!Array.isArray(current) || current.length === 0) return current;
      if (current.length === 1) return [100];

      const stepUnits = 100 / PAYOUT_PERCENT_STEP;
      const nextUnits = current.map((value) => Math.max(0, Math.round(value / PAYOUT_PERCENT_STEP)));
      const currentUnits = nextUnits[index] ?? 0;
      const targetUnits = Math.max(0, Math.min(stepUnits, Math.round(requestedPercent / PAYOUT_PERCENT_STEP)));
      const delta = targetUnits - currentUnits;
      if (delta === 0) return current;

      const otherIndexes = nextUnits.map((_, rowIndex) => rowIndex).filter((rowIndex) => rowIndex !== index);
      if (delta > 0) {
        let reducible = 0;
        for (const rowIndex of otherIndexes) reducible += nextUnits[rowIndex];
        const applied = Math.min(delta, reducible);
        if (applied <= 0) return current;

        nextUnits[index] = currentUnits + applied;
        let remaining = applied;
        for (let cursor = otherIndexes.length - 1; cursor >= 0 && remaining > 0; cursor -= 1) {
          const rowIndex = otherIndexes[cursor];
          const cut = Math.min(nextUnits[rowIndex], remaining);
          nextUnits[rowIndex] -= cut;
          remaining -= cut;
        }
      } else {
        const release = Math.abs(delta);
        nextUnits[index] = Math.max(0, currentUnits - release);
        let remaining = release;
        let cursor = 0;
        while (remaining > 0 && otherIndexes.length > 0) {
          const rowIndex = otherIndexes[cursor % otherIndexes.length];
          if (nextUnits[rowIndex] < stepUnits) {
            nextUnits[rowIndex] += 1;
            remaining -= 1;
          }
          cursor += 1;
        }
      }

      return nextUnits.map((unit) => unit * PAYOUT_PERCENT_STEP);
    });
  };

  const handleApplyShareOverride = () => {
    setPayoutSaveNotice('');
    const maxPayoutSlots = Math.max(1, Math.min(players.length || 1, getTournamentPayoutPositionLimit(accessTier) ?? Infinity));
    const nextPositions = Math.max(1, Math.min(maxPayoutSlots, Number(payoutPositionsInput) || 1));
    const normalizedShares = normalizePayoutPercentages(payoutShareDraft, nextPositions);

    if (currentTournament.status === 'ACTIVE') {
      const confirmed = window.confirm(
        'Override winner payout percentages during an active tournament?\n\n' +
          'This is strongly discouraged unless discussed with players beforehand. Bracket results stay unchanged.'
      );
      if (!confirmed) return;
    }

    setPayoutShareDraft(normalizedShares);
    updateTournament(currentTournament.id, {
      payoutPositions: nextPositions,
      payoutPercentages: normalizedShares
    });
    const savedState = useTournamentStore.getState();
    if (!savedState.error && savedState.currentTournament?.id === currentTournament.id) {
      setPayoutSaveNotice(savedState.currentTournament.sync
        ? 'Share overrides saved on this device. Shared synchronization may still be pending.'
        : 'Share overrides saved on this device.');
    }
  };

  const updateBroadcastConfig = useCallback((updater: (current: BroadcastRuntimeConfig) => BroadcastRuntimeConfig) => {
    setBroadcastConfig((current) => {
      const next = updater(current);
      saveBroadcastRuntimeConfig(next);
      return next;
    });
  }, []);

  const assignCameraToTable = (cameraId: string, tableNumber: number) => {
    const normalizedTable = Math.max(1, Math.min(totalTables, Math.floor(Number(tableNumber) || 1)));
    updateBroadcastConfig((current) => ({
      ...current,
      cameraTableMap: {
        ...(current.cameraTableMap ?? {}),
        [cameraId]: normalizedTable
      }
    }));
  };

  const assignCameraToDefaultTable = useCallback((cameraId: string) => {
    updateBroadcastConfig((current) =>
      current.cameraTableMap?.[cameraId]
        ? current
        : {
            ...current,
            cameraTableMap: { ...(current.cameraTableMap ?? {}), [cameraId]: 1 }
          }
    );
  }, [updateBroadcastConfig]);

  useEffect(() => {
    if (currentTournament.eventType !== 'STANDALONE_MATCH' || currentTournament.id !== id || !selectedCameraSource?.id) return;
    const cameraId = selectedCameraSource.id;
    updateBroadcastConfig((current) => current.cameraTableMap?.[cameraId] === 1 ? current : {
      ...current, cameraTableMap: { ...(current.cameraTableMap ?? {}), [cameraId]: 1 }
    });
  }, [currentTournament.eventType, currentTournament.id, id, selectedCameraSource?.id, updateBroadcastConfig]);

  const markCameraConnected = useCallback((cameraId: string, selectCamera = true) => {
    updateBroadcastConfig((current) => {
      const connected = new Set(current.connectedCameraIds ?? []);
      connected.add(cameraId);
      return {
        ...current,
        connectedCameraIds: maxCameraFeeds === null ? Array.from(connected) : Array.from(connected).slice(0, maxCameraFeeds),
        cameraId: selectCamera ? cameraId : current.cameraId
      };
    });
  }, [maxCameraFeeds, updateBroadcastConfig]);

  const registerConnectedRemoteCamera = () => {
    setCameraPairStatus('Paired and streaming.');
    setCameraConnectionState('CONNECTED');
    setCameraStatusNote('Remote camera connected and streaming.');
    if (remoteCameraRegisteredRef.current) return;

    remoteCameraRegisteredRef.current = true;
    markCameraConnected('remote-phone');
    assignCameraToDefaultTable('remote-phone');
  };

  useEffect(() => {
    const syncPhoneCameraSessions = () => {
      const sessions = getRemotePhoneCameraSessions();
    const currentIds = new Set(sessions.map((session) => session.cameraId));
    const removedIds = Array.from(knownPhoneCameraIdsRef.current).filter((cameraId) => !currentIds.has(cameraId));
    if (removedIds.length > 0) {
      removedIds.forEach((cameraId) => registeredPhoneCameraIdsRef.current.delete(cameraId));
      updateBroadcastConfig((current) => {
        const remainingCameraIds = (current.connectedCameraIds ?? []).filter((cameraId) => !removedIds.includes(cameraId));
        return {
          ...current,
          cameraId: removedIds.includes(current.cameraId) ? remainingCameraIds[0] ?? '' : current.cameraId,
          connectedCameraIds: remainingCameraIds,
          cameraTableMap: Object.fromEntries(
            Object.entries(current.cameraTableMap ?? {}).filter(([cameraId]) => !removedIds.includes(cameraId))
          )
        };
      });
    }
    knownPhoneCameraIdsRef.current = currentIds;
    setPhoneCameraSessions(sessions);
    setSelectedPhoneCameraId((current) =>
      sessions.some((session) => session.cameraId === current)
        ? current
        : sessions[0]?.cameraId ?? 'remote-phone-1'
    );
    sessions.forEach((session) => {
      if (session.status !== 'connected' || !session.stream || registeredPhoneCameraIdsRef.current.has(session.cameraId)) return;
      registeredPhoneCameraIdsRef.current.add(session.cameraId);
      const wasAlreadyRegistered = getBroadcastRuntimeConfig().connectedCameraIds.includes(session.cameraId);
      updateBroadcastConfig((current) => ({
        ...current,
        cameraList: [
          ...current.cameraList.filter((camera) => camera.id !== session.cameraId),
          {
            id: session.cameraId,
            name: `Phone Camera ${Number(session.cameraId.replace('remote-phone-', '')) || 1}`,
            type: 'WIFI',
            connection: 'Strong'
          }
        ]
      }));
      markCameraConnected(session.cameraId, session.cameraId === selectedPhoneCameraIdRef.current);
      assignCameraToDefaultTable(session.cameraId);
      if (!wasAlreadyRegistered) {
        setCameraStatusNote(`Phone camera ${Number(session.cameraId.replace('remote-phone-', '')) || 1} connected. Choose its table below.`);
      }
    });
    };
    syncPhoneCameraSessions();
    return subscribeToRemotePhoneCameraSessions(syncPhoneCameraSessions);
  }, [assignCameraToDefaultTable, markCameraConnected, maxCameraFeeds, totalTables, updateBroadcastConfig]);

  useEffect(() => {
    if (cameraInputMode !== 'QR') return;
    const selectedSession = phoneCameraSessions.find((session) => session.cameraId === selectedPhoneCameraId);
    if (selectedSession?.stream) {
      activeCameraStreamRef.current = selectedSession.stream;
      setActivePreviewStream(selectedSession.stream);
      setCameraConnectionState(selectedSession.status === 'connected' ? 'CONNECTED' : 'DISCONNECTED');
      return;
    }
    if (activeCameraStreamRef.current) {
      activeCameraStreamRef.current = null;
      setActivePreviewStream(null);
      setCameraConnectionState('DISCONNECTED');
    }
  }, [cameraInputMode, phoneCameraSessions, selectedPhoneCameraId]);

  const setPlayerIdentity = (
    playerId: string,
    mode: 'LINKED' | 'LOCAL_ONLY',
    universalProfileId: string | null
  ) => {
    const updatedPlayers = useTournamentStore.getState().currentTournament?.players.map((player) => {
      if (player.id !== playerId) return player;
      return {
        ...player,
        identityMode: mode,
        universalProfileId
      };
    });
    if (updatedPlayers) updateTournament(currentTournament.id, { players: updatedPlayers });
  };

  const handleSetPlayerLocalOnly = (playerId: string) => {
    setPlayerIdentity(playerId, 'LOCAL_ONLY', null);
    setIdentityPromptOpenByPlayerId((current) => ({ ...current, [playerId]: false }));
  };

  const handleRegisterPlayerAccount = async (playerId: string, universalProfileId: string) => {
    const player = players.find((entry) => entry.id === playerId);
    const email = (identityEmailByPlayerId[playerId] ?? '').trim().toLowerCase();
    if (!player) return;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setPlayerRegistrationError('A valid email address is required to register or link this player.');
      return;
    }
    setPlayerRegistrationError('');
    setPlayerRegistrationNotice('');
    try {
      const result = await registerTournamentPlayer({
        tournamentId: currentTournament.id,
        playerId,
        displayName: player.displayName,
        email,
        universalProfileId
      });
      const updatedPlayers = useTournamentStore.getState().currentTournament?.players.map((entry) =>
        entry.id === playerId
          ? { ...entry, identityMode: 'LINKED' as const, universalProfileId, email, accountStatus: result.status, accountUserId: result.userId }
          : entry
      );
      if (updatedPlayers) updateTournament(currentTournament.id, { players: updatedPlayers });
      setIdentityPromptOpenByPlayerId((current) => ({ ...current, [playerId]: false }));
      setPlayerRegistrationNotice(
        result.status === 'LINKED'
          ? `${player.displayName} was linked to an existing player account.`
          : `A verification invitation was sent to ${email}.`
      );
    } catch (failure) {
      setPlayerRegistrationError(failure instanceof Error ? failure.message : 'Unable to register the player account.');
    }
  };

  const handleSelectChannel = (channelId: string) => {
    const nextChannel = allowedBroadcastChannels.find((channel) => channel.id === channelId);
    if (!nextChannel) return;
    updateBroadcastConfig((current) => ({
      ...current,
      channelId: channelId
    }));
  };

  const handleSelectPhoneCamera = (cameraId: string) => {
    setSelectedPhoneCameraId(cameraId);
    setCameraSourceId(cameraId);
    updateBroadcastConfig((current) => ({ ...current, cameraId }));
  };

  const handleSelectBroadcastCamera = (cameraId: string) => {
    const source = connectedCameraSources.find((camera) => camera.id === cameraId);
    if (!source) return;

    updateBroadcastConfig((current) => ({ ...current, cameraId }));
    setCameraConnectionState('DISCONNECTED');
    setCameraError(null);
    if (cameraId.startsWith('remote-phone-')) {
      setCameraInputMode('QR');
      handleSelectPhoneCamera(cameraId);
      setCameraStatusNote(`${source.name} selected for the broadcast.`);
      return;
    }

    setCameraSourceId(cameraId);
    if (source.type === 'NETWORK') {
      const networkSource = broadcastConfig.cameraList.find((camera) => camera.id === cameraId);
      if (!networkSource) return;
      setNetworkCameraName(networkSource.name);
      setNetworkCameraUrl(networkSource.streamUrl ?? '');
      setCameraInputMode('NETWORK');
    } else {
      setCameraInputMode('USB');
    }
    setCameraStatusNote(`${source.name} selected for the broadcast.`);
  };

  const stopActiveCameraStream = () => {
    const activeStream = activeCameraStreamRef.current;
    if (activeStream) {
      const managedPhoneStream = phoneCameraSessions.some((session) => session.stream === activeStream);
      if (!managedPhoneStream) activeStream.getTracks().forEach((track) => track.stop());
      activeCameraStreamRef.current = null;
    }
    broadcastHostSession.stream = null;
    setActivePreviewStream(null);
    setPreviewVideoActive(false);
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
      previewVideoRef.current.removeAttribute('src');
      previewVideoRef.current.load();
    }
  };

  const stopPairingSession = async (notifySender = true) => {
    if (broadcastHostSession.stopPairing && broadcastHostSession.stopPairing !== stopPairingSession) {
      await broadcastHostSession.stopPairing();
    }
    if (broadcastHostSession.stopPairing === stopPairingSession) {
      broadcastHostSession.stopPairing = null;
    }
    if (offerTimeoutRef.current !== null) {
      window.clearTimeout(offerTimeoutRef.current);
      offerTimeoutRef.current = null;
    }
    if (offerResendLoopRef.current !== null) {
      window.clearInterval(offerResendLoopRef.current);
      offerResendLoopRef.current = null;
    }
    const signalClient = pairSignalClientRef.current;
    if (notifySender && signalClient) {
      try {
        await signalClient.send({ type: 'stop', from: 'host', ts: Date.now(), sessionId: activeHostSessionIdRef.current });
      } catch {
        // ignore final signal errors while tearing down local state
      }
    }
    signalClient?.close();
    pairSignalClientRef.current = null;
    activeHostSessionIdRef.current = '';
    activeSenderSessionIdRef.current = '';
    activePairCodeRef.current = '';
    hostSignalSequenceRef.current = 0;
    hostIceSequenceRef.current = 0;
    hostPreviewAttachSequenceRef.current = 0;
    offerResendAttemptRef.current = 0;
    senderReadySeenRef.current = false;
    senderAnswerSeenRef.current = false;
    offerInFlightRef.current = false;
    hostIceSentLoggedRef.current = false;
    senderIceReceivedLoggedRef.current = false;
    remoteCameraRegisteredRef.current = false;
    remoteVideoTrackRef.current = null;

    const pairPeer = pairPeerRef.current;
    if (pairPeer) {
      pairPeer.close();
      pairPeerRef.current = null;
    }

    pendingIncomingIceCandidatesRef.current = [];
    setCameraPairCode('');
    broadcastHostSession.pairCode = '';
    setCameraPairStatus('Not paired');
  };

  async function prepareHostPairingSession(nextPairCode: string, forceReset = false) {
    const existingSignalClient = pairSignalClientRef.current;
    if (!forceReset && existingSignalClient && pairPeerRef.current && activePairCodeRef.current === nextPairCode) {
      return;
    }

    await stopPairingSession(false);
    broadcastHostSession.stopPairing = stopPairingSession;
    activePairCodeRef.current = nextPairCode;
    activeHostSessionIdRef.current = generatePairSessionId();
    activeSenderSessionIdRef.current = '';
    hostSignalSequenceRef.current = 0;
    hostIceSequenceRef.current = 0;
    hostPreviewAttachSequenceRef.current = 0;
    offerResendAttemptRef.current = 0;
    senderReadySeenRef.current = false;
    senderAnswerSeenRef.current = false;
    hostIceSentLoggedRef.current = false;
    senderIceReceivedLoggedRef.current = false;
    reportHostConnectionEvent('pair-code-generated', 'Host generated new pair code.', 'INFO', nextPairCode);
    const signalClient = await createPairSignalClient(nextPairCode, handleIncomingPairSignal);
    pairSignalClientRef.current = signalClient;
    reportHostConnectionEvent('signal-client-ready', `Signal client ready using ${signalClient.transport}.`, 'INFO', nextPairCode);

    const turnIceConfiguration = await getTemporaryIceConfiguration({
      onDiagnostic: (message) => {
        reportHostConnectionEvent('turn-ice-config-fallback', message, 'WARN', nextPairCode);
      }
    });
    reportHostConnectionEvent(
      'turn-ice-config',
      `Host using ${turnIceConfiguration.source === 'cloudflare-turn' ? 'temporary Cloudflare' : 'legacy fallback'} ICE configuration; serverCount=${turnIceConfiguration.iceServers.length}.`,
      turnIceConfiguration.source === 'cloudflare-turn' ? 'INFO' : 'WARN',
      nextPairCode
    );

    const peer = new RTCPeerConnection({ iceServers: turnIceConfiguration.iceServers });
    peer.addTransceiver('video', { direction: 'recvonly' });
    pairPeerRef.current = peer;
    peer.ontrack = (event) => {
      if (event.track.kind !== 'video') return;
      const incomingStream = event.streams?.[0] ?? new MediaStream();
      if (!incomingStream.getTracks().includes(event.track)) {
        incomingStream.addTrack(event.track);
      }
      if (!incomingStream.getTracks().length) return;
      stopActiveCameraStream();
      remoteVideoTrackRef.current = event.track;
      activeCameraStreamRef.current = incomingStream;
      broadcastHostSession.stream = incomingStream;
      setActivePreviewStream(incomingStream);
      setPreviewVideoActive(false);
      event.track.onunmute = () => {
        const peerIsConnected =
          peer.connectionState === 'connected' ||
          peer.iceConnectionState === 'connected' ||
          peer.iceConnectionState === 'completed';
        if (peerIsConnected) registerConnectedRemoteCamera();
      };
      event.track.onmute = () => {
        setPreviewVideoActive(false);
        setCameraStatusNote('Remote camera is connected but is not currently sending video frames.');
      };
      event.track.onended = () => {
        if (remoteVideoTrackRef.current === event.track) remoteVideoTrackRef.current = null;
        stopActiveCameraStream();
        remoteCameraRegisteredRef.current = false;
        updateBroadcastConfig((current) => ({
          ...current,
          connectedCameraIds: (current.connectedCameraIds ?? []).filter((id) => id !== 'remote-phone')
        }));
        setPreviewVideoActive(false);
        setCameraConnectionState('DISCONNECTED');
        setCameraPairStatus('Remote camera video ended.');
        setCameraStatusNote('Remote video track ended. Reconnect the phone camera to resume preview.');
      };
      const remoteTrackReady =
        peer.connectionState === 'connected' ||
        peer.iceConnectionState === 'connected' ||
        peer.iceConnectionState === 'completed';
      if (remoteTrackReady && !event.track.muted && event.track.readyState === 'live') {
        registerConnectedRemoteCamera();
      } else {
        setCameraStatusNote('Remote video track received; waiting for video frames before marking camera online.');
      }
      reportHostConnectionEvent(
        'host-ontrack',
        `Host received remote video track; readyState=${event.track.readyState}; muted=${event.track.muted}; tracks=${incomingStream.getTracks().length}; streams=${event.streams?.length ?? 0}; ${describeHostPeerState(peer)}`,
        'INFO',
        nextPairCode
      );
    };
    peer.onicecandidate = (event) => {
      if (!event.candidate) {
        reportHostConnectionEvent(
          'host-ice-gathering-complete',
          `Host ICE gathering completed; ${describeHostPeerState(peer)}`,
          'INFO',
          nextPairCode
        );
        return;
      }
      hostIceSequenceRef.current += 1;
      reportHostConnectionEvent(
        'host-ice-generated',
        `Generated host ICE candidate #${hostIceSequenceRef.current}; mid=${event.candidate.sdpMid ?? 'none'}; index=${event.candidate.sdpMLineIndex}; ${describeIceCandidate(event.candidate)}; ${describeHostPeerState(peer)}`,
        'INFO',
        nextPairCode
      );
      if (!pairSignalClientRef.current) return;
      void pairSignalClientRef.current.send({
        type: 'ice',
        from: 'host',
        payload: event.candidate.toJSON(),
        ts: Date.now(),
        sessionId: activeHostSessionIdRef.current
      });
      if (!hostIceSentLoggedRef.current) {
        hostIceSentLoggedRef.current = true;
        reportHostConnectionEvent('host-ice-sent', 'Host sent ICE candidate(s) to sender.', 'INFO', nextPairCode);
      } else {
        reportHostConnectionEvent(
          'host-ice-dispatched',
          `Dispatched host ICE candidate #${hostIceSequenceRef.current}; session=${activeHostSessionIdRef.current}; ${describeIceCandidate(event.candidate)}; ${describeHostPeerState(peer)}`,
          'INFO',
          nextPairCode
        );
      }
    };
    peer.onconnectionstatechange = () => {
      reportHostConnectionEvent(
        'host-connection-state',
        `Host peer connection state=${peer.connectionState}; ${describeHostPeerState(peer)}`,
        peer.connectionState === 'failed' ? 'WARN' : 'INFO',
        nextPairCode
      );
      if (peer.connectionState === 'connected') {
        const hasLiveUnmutedVideo = Boolean(
          remoteVideoTrackRef.current?.readyState === 'live' && !remoteVideoTrackRef.current.muted
        );
        if (hasLiveUnmutedVideo) {
          registerConnectedRemoteCamera();
        } else {
          setCameraPairStatus('Phone connected. Waiting for video frames...');
          setCameraStatusNote('WebRTC is connected, but the phone has not delivered live video yet.');
        }
        offerInFlightRef.current = false;
        reportHostConnectionEvent('host-peer-connected', 'Host WebRTC peer reached connected state.', 'INFO', nextPairCode);
        void describeSelectedCandidatePair(peer).then((summary) => {
          if (!summary) return;
          reportHostConnectionEvent('host-selected-candidate-pair', `${summary}; ${describeHostPeerState(peer)}`, 'INFO', nextPairCode);
        });
      } else if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected') {
        setCameraPairStatus(`Pairing ${peer.connectionState}.`);
        setCameraConnectionState('DISCONNECTED');
        setCameraStatusNote('Remote camera connection stalled. Try reconnecting.');
        offerInFlightRef.current = false;
        reportHostConnectionEvent(
          'host-peer-stalled',
          `Host peer connection state is ${peer.connectionState}.`,
          'WARN',
          nextPairCode
        );
      }
    };
    peer.oniceconnectionstatechange = () => {
      reportHostConnectionEvent(
        'host-ice-state',
        `Host ICE state is ${peer.iceConnectionState}; ${describeHostPeerState(peer)}`,
        peer.iceConnectionState === 'failed' ? 'WARN' : 'INFO',
        nextPairCode
      );
      if (peer.iceConnectionState === 'connected' || peer.iceConnectionState === 'completed') {
        void describeSelectedCandidatePair(peer).then((summary) => {
          if (!summary) return;
          reportHostConnectionEvent('host-selected-candidate-pair', `${summary}; ${describeHostPeerState(peer)}`, 'INFO', nextPairCode);
        });
      }
    };
    peer.onicegatheringstatechange = () => {
      reportHostConnectionEvent(
        'host-ice-gathering-state',
        `Host ICE gathering state is ${peer.iceGatheringState}; ${describeHostPeerState(peer)}`,
        'INFO',
        nextPairCode
      );
    };

    setCameraPairCode(nextPairCode);
    broadcastHostSession.pairCode = nextPairCode;
    setCameraPairStatus('Waiting for phone to scan the QR code...');
    setCameraStatusNote('QR code ready for phone camera pairing.');
    reportHostConnectionEvent('host-waiting-sender', 'Host is waiting for sender ready signal.', 'INFO', nextPairCode);
    setCameraSourceId('remote-phone');
    updateBroadcastConfig((current) => ({
      ...current,
      cameraId: 'remote-phone'
    }));
    startOfferResendLoop(nextPairCode);
    void publishHostOffer(nextPairCode, 'initial').catch((error) => {
      reportHostConnectionEvent(
        'offer-initial-failed',
        error instanceof Error ? error.message : 'Failed to create the initial host offer.',
        'ERROR',
        nextPairCode
      );
    });
  }

  const stopOfferResendLoop = useCallback(() => {
    if (offerResendLoopRef.current !== null) {
      window.clearInterval(offerResendLoopRef.current);
      offerResendLoopRef.current = null;
    }
  }, []);

  const armOfferTimeout = useCallback((pairCode: string) => {
    if (offerTimeoutRef.current !== null) {
      window.clearTimeout(offerTimeoutRef.current);
    }
    offerTimeoutRef.current = window.setTimeout(() => {
      const activePeer = pairPeerRef.current;
      if (!activePeer || activePeer.connectionState === 'connected' || activePeer.remoteDescription || senderAnswerSeenRef.current) {
        return;
      }
      const senderReadySeen = senderReadySeenRef.current;
      stopOfferResendLoop();
      reportHostConnectionEvent(
        senderReadySeen ? 'offer-unanswered-timebox' : 'sender-ready-never-received',
        senderReadySeen
          ? 'Fail-fast cutoff: sender reached ready but no answer arrived within 12 seconds after offer publishes.'
          : 'Fail-fast cutoff: sender ready was never observed within 12 seconds.',
        'WARN',
        pairCode
      );
      setCameraConnectionState('DISCONNECTED');
      setCameraPairStatus('Pairing timed out (fail-fast).');
      setCameraStatusNote(
        senderReadySeen
          ? 'Sender reached ready, but offer/answer did not complete.'
          : 'Sender ready was not observed. Verify sender transport and pair code.'
      );
    }, 12000);
  }, [reportHostConnectionEvent, stopOfferResendLoop]);

  const publishHostOffer = useCallback(async (pairCode: string, reason: 'initial' | 'resend') => {
    const peer = pairPeerRef.current;
    const signalClient = pairSignalClientRef.current;
    if (!peer || !signalClient) return false;
    if (isPeerConnected(peer) || peer.remoteDescription || senderAnswerSeenRef.current) return false;

    let createdFreshOffer = false;
    try {
      let offer: RTCSessionDescriptionInit | null = peer.localDescription;
      if (!offer || offer.type !== 'offer' || peer.signalingState !== 'have-local-offer') {
        if (offerInFlightRef.current) {
          reportHostConnectionEvent('offer-skip-inflight', 'Skipped creating a second offer while one is already in-flight.', 'WARN');
          return false;
        }
        offerInFlightRef.current = true;
        createdFreshOffer = true;
        if (reason === 'initial') {
          reportHostConnectionEvent('offer-creating', 'Host is creating offer for sender.');
        }
        offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        reportHostConnectionEvent(
          'offer-local-description-set',
          `Host local offer description set; ${describeHostPeerState(peer)}`,
          'INFO',
          pairCode
        );
      }

      if (senderAnswerSeenRef.current || isPeerConnected(peer) || peer.remoteDescription) {
        return false;
      }

      reportHostConnectionEvent(
        reason === 'initial' ? 'offer-send-start' : 'offer-resend-start',
        `Publishing ${reason} offer; hasRemoteDescription=${Boolean(peer.remoteDescription)}; ${describeHostPeerState(peer)}`,
        'INFO',
        pairCode
      );
      await signalClient.send({
        type: 'offer',
        from: 'host',
        payload: peer.localDescription?.toJSON() ?? offer,
        ts: Date.now(),
        sessionId: activeHostSessionIdRef.current
      });
      reportHostConnectionEvent(
        reason === 'initial' ? 'offer-sent' : 'offer-resent',
        reason === 'initial' ? 'Host offer sent to sender.' : 'Re-sent existing local offer while waiting for sender ready.'
      );
      armOfferTimeout(pairCode);
      return true;
    } finally {
      if (createdFreshOffer) {
        offerInFlightRef.current = false;
      }
    }
  }, [armOfferTimeout, describeHostPeerState, reportHostConnectionEvent]);

  const startOfferResendLoop = useCallback((pairCode: string) => {
    const MAX_RESEND_ATTEMPTS = 6;
    stopOfferResendLoop();
    offerResendAttemptRef.current = 0;
    offerResendLoopRef.current = window.setInterval(() => {
      const peer = pairPeerRef.current;
      const signalClient = pairSignalClientRef.current;
      if (!peer || !signalClient || peer.connectionState === 'connected' || peer.remoteDescription) {
        stopOfferResendLoop();
        return;
      }
      if (senderAnswerSeenRef.current) {
        stopOfferResendLoop();
        return;
      }
      if (senderReadySeenRef.current) {
        stopOfferResendLoop();
        reportHostConnectionEvent(
          'offer-resend-paused-sender-ready',
          'Paused periodic offer resend loop because sender is already in ready state and should be negotiating the current offer.',
          'INFO',
          pairCode
        );
        return;
      }
      if (offerResendAttemptRef.current >= MAX_RESEND_ATTEMPTS) {
        stopOfferResendLoop();
        reportHostConnectionEvent(
          senderReadySeenRef.current ? 'offer-resend-cutoff' : 'offer-resend-cutoff-no-ready',
          senderReadySeenRef.current
            ? `Fail-fast cutoff reached after ${MAX_RESEND_ATTEMPTS} resend attempts without receiving sender answer.`
            : `Fail-fast cutoff reached after ${MAX_RESEND_ATTEMPTS} resend attempts before sender ready.`,
          'WARN',
          pairCode
        );
        setCameraConnectionState('DISCONNECTED');
        setCameraPairStatus('Pairing timed out (resend cutoff).');
        setCameraStatusNote('Stopped infinite offer resend loop. Check signaling diagnostics.');
        return;
      }
      offerResendAttemptRef.current += 1;

      void publishHostOffer(pairCode, 'resend').catch((error) => {
        reportHostConnectionEvent(
          'offer-resend-failed',
          error instanceof Error ? error.message : 'Failed to resend host offer.',
          'WARN',
          pairCode
        );
      });
    }, 2500);
  }, [publishHostOffer, reportHostConnectionEvent, stopOfferResendLoop]);

  const handleIncomingPairSignal = async (message: PairSignalMessage) => {
    console.debug('[tdtv-host] signal message received', message, {
      hasPeer: Boolean(pairPeerRef.current),
      hasSignalClient: Boolean(pairSignalClientRef.current),
      pairCode: cameraPairCode
    });
    if (message.from !== 'sender') return;
    const activePairCode = activePairCodeRef.current || cameraPairCode || 'pending';
    const currentPeer = pairPeerRef.current;
    const signalSequence = (hostSignalSequenceRef.current += 1);
    const hostAlreadyLinked = Boolean(
      currentPeer &&
      (currentPeer.connectionState === 'connected' || currentPeer.remoteDescription)
    );
    reportHostConnectionEvent(
      'sender-signal-received',
      `Inbound sender signal #${signalSequence}: type=${message.type}; session=${message.sessionId ?? 'none'}; activeHostSession=${activeHostSessionIdRef.current || 'none'}; activeSenderSession=${activeSenderSessionIdRef.current || 'none'}; ${describeHostPeerState(currentPeer)}`,
      'INFO',
      activePairCode
    );
    if (
      message.type === 'ready' &&
      message.sessionId &&
      activeSenderSessionIdRef.current &&
      message.sessionId !== activeSenderSessionIdRef.current
    ) {
      reportHostConnectionEvent(
        'sender-session-rollover',
        `Sender started a new session ${message.sessionId}; replacing prior sender session ${activeSenderSessionIdRef.current}. Host was ${hostAlreadyLinked ? 'already linked' : 'not linked'}.`,
        'WARN',
        activePairCode
      );
      activeSenderSessionIdRef.current = message.sessionId;
      if (!hostAlreadyLinked) {
        await publishHostOffer(activePairCodeRef.current || cameraPairCode || 'pending', 'resend');
      }
      return;
    }
    if (message.sessionId && activeSenderSessionIdRef.current && message.sessionId !== activeSenderSessionIdRef.current) {
      if (message.type === 'answer' || message.type === 'ice') {
        const previousSenderSessionId = activeSenderSessionIdRef.current;
        activeSenderSessionIdRef.current = message.sessionId;
        reportHostConnectionEvent(
          'sender-session-refresh',
          `Adopting refreshed sender session ${message.sessionId} after a sender reconnect. Previous active session was ${previousSenderSessionId}.`,
          'WARN',
          activePairCode
        );
      } else {
        reportHostConnectionEvent(
          'sender-session-stale',
          `Ignoring stale sender session ${message.sessionId}. Active session is ${activeSenderSessionIdRef.current}.`,
          'WARN',
          activePairCode
        );
        return;
      }
    }
    if (message.sessionId && !activeSenderSessionIdRef.current && message.type === 'ready') {
      activeSenderSessionIdRef.current = message.sessionId;
    }
    const peer = pairPeerRef.current;
    const signalClient = pairSignalClientRef.current;
    if (!peer || !signalClient) {
      const activePairCode = activePairCodeRef.current || cameraPairCode || generatePairCode();
      reportHostConnectionEvent(
        'sender-signal-without-session',
        'Sender signal arrived without an active host pairing session; recovering the session.',
        'WARN',
        activePairCode
      );
      await prepareHostPairingSession(activePairCode);
      return;
    }

    try {
      if (message.type === 'ready') {
        const alreadyReady = senderReadySeenRef.current;
        senderReadySeenRef.current = true;
        if (peer.connectionState === 'connected' || peer.remoteDescription) {
          senderAnswerSeenRef.current = true;
          reportHostConnectionEvent(
            'sender-ready-ignored-linked',
            `Sender ready received but host is already linked to this session. Continuing active connection; ${describeHostPeerState(peer)}`,
            'INFO',
            activePairCode
          );
          return;
        }
        if (alreadyReady) {
          reportHostConnectionEvent(
            'sender-ready-duplicate-ignored',
            `Duplicate sender ready ignored while awaiting answer; ${describeHostPeerState(peer)}`,
            'INFO',
            activePairCode
          );
          return;
        }
        stopOfferResendLoop();
        if (message.sessionId) {
          activeSenderSessionIdRef.current = message.sessionId;
        }
        reportHostConnectionEvent(
          'sender-ready-received',
          `Sender ready signal received by host; session=${message.sessionId ?? 'none'}; ${describeHostPeerState(peer)}`,
          'INFO',
          activePairCode
        );
        setCameraPairStatus('Phone ready. Building secure connection...');
        await publishHostOffer(activePairCodeRef.current || cameraPairCode || 'pending', 'resend');
        return;
      }
      if (message.type === 'answer' && message.payload) {
        senderAnswerSeenRef.current = true;
        if (message.sessionId && activeSenderSessionIdRef.current && message.sessionId !== activeSenderSessionIdRef.current) {
          reportHostConnectionEvent(
            'answer-session-stale',
            `Ignoring stale sender answer for ${message.sessionId}. Active sender session is ${activeSenderSessionIdRef.current}.`,
            'WARN',
            activePairCodeRef.current || cameraPairCode || 'pending'
          );
          return;
        }
        reportHostConnectionEvent(
          'answer-received',
          `Host received answer from sender; session=${message.sessionId ?? 'none'}; ${describeHostPeerState(peer)}`,
          'INFO',
          activePairCodeRef.current || cameraPairCode || 'pending'
        );
        if (message.sessionId) {
          activeSenderSessionIdRef.current = message.sessionId;
        }
        const answer = message.payload as RTCSessionDescriptionInit;
        if (peer.signalingState === 'stable' && peer.remoteDescription) {
          setCameraPairStatus('Remote camera linked.');
          reportHostConnectionEvent('answer-ignored-stable', 'Received answer while already stable; treating link as connected.');
          return;
        }
        if (offerTimeoutRef.current !== null) {
          window.clearTimeout(offerTimeoutRef.current);
          offerTimeoutRef.current = null;
        }
        stopOfferResendLoop();
        reportHostConnectionEvent(
          'answer-apply-start',
          `Applying sender answer; session=${message.sessionId ?? 'none'}; ${describeHostPeerState(peer)}`,
          'INFO',
          activePairCodeRef.current || cameraPairCode || 'pending'
        );
        await peer.setRemoteDescription(new RTCSessionDescription(answer));
        reportHostConnectionEvent(
          'answer-remote-description-set',
          `Host applied remote answer description; session=${message.sessionId ?? 'none'}; ${describeHostPeerState(peer)}`,
          'INFO',
          activePairCodeRef.current || cameraPairCode || 'pending'
        );
        void describeSelectedCandidatePair(peer).then((summary) => {
          if (!summary) return;
          reportHostConnectionEvent('host-selected-candidate-pair', `${summary}; ${describeHostPeerState(peer)}`, 'INFO', activePairCodeRef.current || cameraPairCode || 'pending');
        });
        for (const candidate of pendingIncomingIceCandidatesRef.current) {
          try {
            await peer.addIceCandidate(new RTCIceCandidate(candidate));
            reportHostConnectionEvent(
              'pending-ice-applied',
              `Applied queued sender ICE candidate; candidateMid=${candidate.sdpMid ?? 'none'}; candidateIndex=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${describeHostPeerState(peer)}`,
              'INFO',
              activePairCodeRef.current || cameraPairCode || 'pending'
            );
          } catch (error) {
            pendingIncomingIceCandidatesRef.current.push(candidate);
            reportHostConnectionEvent(
              'pending-ice-requeue',
              `Queued sender ICE candidate could not be applied yet; candidateMid=${candidate.sdpMid ?? 'none'}; candidateIndex=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${error instanceof Error ? error.message : 'unknown error'}; ${describeHostPeerState(peer)}`,
              'WARN',
              activePairCodeRef.current || cameraPairCode || 'pending'
            );
          }
        }
        pendingIncomingIceCandidatesRef.current = pendingIncomingIceCandidatesRef.current.filter((candidate, index, list) => list.indexOf(candidate) === index);
        setCameraConnectionState('DISCONNECTED');
        setCameraPairStatus('Answer received. Waiting for ICE connection to stabilize.');
        setCameraStatusNote('Remote camera answered; still waiting for final peer connection confirmation.');
        reportHostConnectionEvent('host-answer-applied', 'Host applied sender answer and is waiting for ICE to settle before marking the camera live.');
        return;
      }
      if (message.type === 'ice' && message.payload) {
        if (message.sessionId && activeSenderSessionIdRef.current && message.sessionId !== activeSenderSessionIdRef.current) {
          reportHostConnectionEvent(
            'sender-ice-session-stale',
            `Ignoring stale sender ICE for ${message.sessionId}. Active sender session is ${activeSenderSessionIdRef.current}.`,
            'WARN',
            activePairCodeRef.current || cameraPairCode || 'pending'
          );
          return;
        }
        if (!senderIceReceivedLoggedRef.current) {
          senderIceReceivedLoggedRef.current = true;
          reportHostConnectionEvent('sender-ice-received', 'Host received ICE candidate(s) from sender.');
        }
        const candidate = message.payload as RTCIceCandidateInit;
        if (peer.remoteDescription) {
          try {
            reportHostConnectionEvent(
              'sender-ice-apply-start',
              `Applying sender ICE; candidateMid=${candidate.sdpMid ?? 'none'}; candidateIndex=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${describeHostPeerState(peer)}`,
              'INFO',
              activePairCodeRef.current || cameraPairCode || 'pending'
            );
            await peer.addIceCandidate(new RTCIceCandidate(candidate));
            reportHostConnectionEvent(
              'sender-ice-applied',
              `Applied sender ICE; candidateMid=${candidate.sdpMid ?? 'none'}; candidateIndex=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${describeHostPeerState(peer)}`,
              'INFO',
              activePairCodeRef.current || cameraPairCode || 'pending'
            );
          } catch (error) {
            pendingIncomingIceCandidatesRef.current.push(candidate);
            reportHostConnectionEvent(
              'sender-ice-requeue',
              `Unable to apply sender ICE yet; candidateMid=${candidate.sdpMid ?? 'none'}; candidateIndex=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${error instanceof Error ? error.message : 'unknown error'}; ${describeHostPeerState(peer)}`,
              'WARN',
              activePairCodeRef.current || cameraPairCode || 'pending'
            );
          }
        } else {
          pendingIncomingIceCandidatesRef.current.push(candidate);
          reportHostConnectionEvent(
            'sender-ice-queued',
            `Queued sender ICE until remote description is set; candidateMid=${candidate.sdpMid ?? 'none'}; candidateIndex=${candidate.sdpMLineIndex}; ${describeIceCandidate(candidate)}; ${describeHostPeerState(peer)}`,
            'INFO',
            activePairCodeRef.current || cameraPairCode || 'pending'
          );
        }
        return;
      }
      if (message.type === 'error') {
        const payload = (message.payload && typeof message.payload === 'object')
          ? message.payload as Record<string, unknown>
          : null;
        const senderStage = typeof payload?.stage === 'string' ? payload.stage : 'unknown';
        const senderDetail = typeof payload?.detail === 'string' ? payload.detail : 'Sender reported an unspecified error.';
        const senderSeverity = typeof payload?.severity === 'string' ? payload.severity : 'WARN';
        reportHostConnectionEvent(
          'sender-error-signal',
          `Sender reported ${senderStage} (${senderSeverity}): ${senderDetail}`,
          'WARN',
          activePairCodeRef.current || cameraPairCode || 'pending'
        );
        setCameraStatusNote(`Sender error: ${senderStage}`);
        return;
      }
      if (message.type === 'stop') {
        reportHostConnectionEvent('sender-stop', 'Sender requested stop.');
        await stopPairingSession(false);
        stopActiveCameraStream();
        setCameraConnectionState('DISCONNECTED');
        setCameraStatusNote('Remote camera disconnected.');
      }
    } catch (error) {
      offerInFlightRef.current = false;
      reportHostConnectionEvent(
        'host-signal-processing-failed',
        error instanceof Error ? error.message : 'Failed to process remote camera signal.',
        'ERROR'
      );
      setCameraError(error instanceof Error ? error.message : 'Failed to process remote camera signal.');
    }
  };

  const handleStartRemotePairing = async () => {
    if (!canUseQrCamera) {
      setCameraError('Broadcast camera pairing unlocks with Pro or higher.');
      return;
    }
    if (!isSupabaseConfigured) {
      const pairingError = getPairingAvailabilityError();
      setCameraError(pairingError ?? 'Remote camera pairing requires Supabase realtime signaling.');
      setCameraPairStatus('Unavailable');
      setCameraStatusNote('Remote camera pairing is disabled until the app is configured with Supabase realtime signaling.');
      return;
    }
    if (typeof window === 'undefined' || typeof RTCPeerConnection === 'undefined') {
      setCameraError('WebRTC is not supported in this browser.');
      return;
    }
    if (phoneCameraSessions.length >= MAX_REMOTE_PHONE_CAMERAS) {
      setCameraError(`A maximum of ${MAX_REMOTE_PHONE_CAMERAS} phone cameras can be paired at once.`);
      return;
    }
    if (maxCameraFeeds !== null && connectedFeedCount + phoneCameraSessions.filter((session) => session.status !== 'connected').length >= maxCameraFeeds) {
      setCameraError(`Feed limit reached for your tier (${maxCameraFeeds}). Disconnect another feed first.`);
      return;
    }

    setIsRemotePairConnecting(true);
    setCameraError(null);
    reportHostConnectionEvent('pairing-start-requested', 'Host pairing start requested.');

    try {
      const session = await createRemotePhoneCameraSession();
      const currentSelectionIsLive = phoneCameraSessions.some(
        (existing) => existing.cameraId === selectedPhoneCameraId && existing.stream
      );
      if (!currentSelectionIsLive) handleSelectPhoneCamera(session.cameraId);
      setCameraPairStatus(`QR ready for Phone Camera ${Number(session.cameraId.replace('remote-phone-', ''))}.`);
      setCameraStatusNote(`Scan the unique QR code for Phone Camera ${Number(session.cameraId.replace('remote-phone-', ''))}.`);
    } catch (error) {
      offerInFlightRef.current = false;
      reportHostConnectionEvent(
        'host-pairing-start-failed',
        error instanceof Error ? error.message : 'Unable to start remote pairing session.',
        'ERROR'
      );
      setCameraError(error instanceof Error ? error.message : 'Unable to start remote pairing session.');
    } finally {
      setIsRemotePairConnecting(false);
    }
  };

  const syncCameraInventory = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      setCameraError('Camera APIs are not available in this browser.');
      return;
    }

    setIsCameraScanning(true);
    setCameraError(null);
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = devices.filter((device) => device.kind === 'videoinput');
      const mappedDevices: BroadcastCameraSource[] = videoDevices.map((device, index) => {
        const label = device.label || `Camera ${index + 1}`;
        const lower = label.toLowerCase();
        const type: BroadcastCameraSource['type'] = lower.includes('obs')
          ? 'OBS'
          : lower.includes('phone') || lower.includes('android') || lower.includes('iphone') || lower.includes('mobile')
            ? 'WIFI'
            : 'USB';
        return {
          id: device.deviceId || `camera-${index + 1}`,
          name: label,
          type,
          connection: type === 'WIFI' ? 'Strong' : 'Medium'
        };
      });

      if (mappedDevices.length === 0) {
        setCameraError('No camera devices detected. Connect a camera source and rescan.');
        return;
      }

      updateBroadcastConfig((current) => ({
        ...current,
        cameraList: [
          ...current.cameraList.filter((camera) => camera.type === 'NETWORK'),
          ...mappedDevices
        ]
      }));
      if (!cameraSourceId || !mappedDevices.some((device) => device.id === cameraSourceId)) {
        setCameraSourceId(mappedDevices[0].id);
      }
      setCameraStatusNote(`Detected ${mappedDevices.length} camera source${mappedDevices.length > 1 ? 's' : ''}.`);
    } catch (error) {
      setCameraError(error instanceof Error ? error.message : 'Unable to scan camera devices.');
    } finally {
      setIsCameraScanning(false);
    }
  }, [cameraSourceId, updateBroadcastConfig]);
  useEffect(() => {
    if (workflowTab !== 'BROADCAST' || !canUseUsbCamera || usbAndCaptureSources.length > 0) return;
    void syncCameraInventory();
  }, [canUseUsbCamera, syncCameraInventory, usbAndCaptureSources.length, workflowTab]);

  const handleConnectSelectedCamera = async () => {
    if (cameraInputMode === 'QR') {
      setCameraError('Use the QR pairing controls below to connect a phone camera.');
      return;
    }
    if (cameraInputMode === 'NETWORK' && !canUseNetworkCamera) {
      setCameraError('Network camera sources require Pro+, Venue, or Platform Admin access.');
      return;
    }
    if (!selectedCameraSource) {
      setCameraError('Select a camera source first.');
      return;
    }
    if (cameraInputMode === 'NETWORK' && !selectedCameraSource.streamUrl) {
      setCameraError('Enter a browser-accessible network camera URL first.');
      return;
    }
    if (maxCameraFeeds !== null && !connectedCameraIds.includes(selectedCameraSource.id) && connectedFeedCount >= maxCameraFeeds) {
      setCameraError(`Feed limit reached for your tier (${maxCameraFeeds}). Disconnect another feed first.`);
      return;
    }
    if (cameraInputMode === 'USB' && (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia)) {
      setCameraError('Camera APIs are not available in this browser.');
      return;
    }

    setIsCameraConnecting(true);
    setCameraError(null);
    setCameraStatusNote('Preparing camera connection…');
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera APIs are not available in this browser.');
      }

      await stopPairingSession();
      setCameraPairCode('');
      broadcastHostSession.pairCode = '';
      stopActiveCameraStream();

      if (cameraInputMode === 'NETWORK') {
        const networkSource: BroadcastCameraSource = {
          id: selectedCameraSource.id,
          name: selectedCameraSource.name,
          type: 'NETWORK',
          connection: 'Medium',
          streamUrl: selectedCameraSource.streamUrl
        };
        updateBroadcastConfig((current) => ({
          ...current,
          cameraList: [
            ...current.cameraList.filter((camera) => camera.type !== 'NETWORK' || camera.id !== networkSource.id),
            networkSource
          ]
        }));
        if (previewVideoRef.current) {
          previewVideoRef.current.src = selectedCameraSource.streamUrl ?? '';
          previewVideoRef.current.muted = true;
          previewVideoRef.current.playsInline = true;
          previewVideoRef.current.load();
          try {
            await previewVideoRef.current.play();
          } catch {
            setCameraStatusNote('Network source loaded, but browser autoplay was blocked.');
          }
        }
      } else {
        const stream = await requestLocalBroadcastMedia({ cameraId: selectedCameraSource.id, audio: false });

        activeCameraStreamRef.current = stream;
        broadcastHostSession.stream = stream;
        setActivePreviewStream(stream);
        if (previewVideoRef.current) {
          previewVideoRef.current.srcObject = stream;
          previewVideoRef.current.muted = true;
          previewVideoRef.current.playsInline = true;
          try {
            await previewVideoRef.current.play();
          } catch {
            setCameraStatusNote('Camera connected, but browser autoplay was blocked.');
          }
        }
      }

      updateBroadcastConfig((current) => ({
        ...current,
        cameraId: selectedCameraSource.id
      }));
      markCameraConnected(selectedCameraSource.id);
      assignCameraToDefaultTable(selectedCameraSource.id);
      setCameraConnectionState('CONNECTED');
      setCameraStatusNote(`Connected to ${selectedCameraSource.name}.`);
      if (cameraInputMode === 'USB') {
        await syncCameraInventory();
      }
    } catch (error) {
      const message =
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Camera access denied. Allow camera permissions in your browser.'
          : error instanceof DOMException && error.name === 'NotFoundError'
            ? 'Selected camera source is unavailable.'
            : error instanceof DOMException && error.name === 'NotReadableError'
              ? 'Camera is busy in another app.'
              : error instanceof Error
                ? error.message
                : 'Unable to connect camera.';
      setCameraError(message);
      setCameraConnectionState('DISCONNECTED');
      setCameraStatusNote('Connection failed.');
    } finally {
      setIsCameraConnecting(false);
    }
  };

  const handleDisconnectWirelessCamera = () => {
    const disconnectCameraId = selectedCameraSource?.id ?? '';
    if (disconnectCameraId.startsWith('remote-phone-')) {
      void stopRemotePhoneCameraSession(disconnectCameraId);
    } else {
      stopActiveCameraStream();
      void stopPairingSession();
      setCameraPairCode('');
      broadcastHostSession.pairCode = '';
    }
    updateBroadcastConfig((current) => {
      const remainingCameraIds = (current.connectedCameraIds ?? []).filter((cameraId) => cameraId !== disconnectCameraId);
      return {
        ...current,
        cameraId: current.cameraId === disconnectCameraId ? remainingCameraIds[0] ?? '' : current.cameraId,
        connectedCameraIds: remainingCameraIds,
        cameraTableMap: Object.fromEntries(
          Object.entries(current.cameraTableMap ?? {}).filter(([cameraId]) => cameraId !== disconnectCameraId)
        )
      };
    });
    setCameraConnectionState('DISCONNECTED');
    setCameraError(null);
    setCameraStatusNote('Camera disconnected.');
  };

  const handleGoLiveToChannel = () => {
    if (!hasConnectedCameraFeed) {
      setCameraError('Connect a camera feed and map it to a table before going live.');
      return;
    }
    if (!hasEligibleBroadcastChannel || !selectedBroadcastChannel) {
      setCameraError('No eligible TDTV channel selected for this tournament.');
      return;
    }
    if (!hasMappedCameraTable) {
      setCameraError('Assign this camera to a table before going live.');
      return;
    }
    setTosConfirmChecked(false);
    setIsGoLiveConfirmOpen(true);
  };

  const handleScheduleBroadcast = async () => {
    if (!canUseTdChannelHub || !currentTournament.id) {
      setCameraError('An eligible TDTV subscription is required to publish a schedule.');
      return;
    }
    setIsBroadcastSaving(true);
    try {
      if (currentTdtvPublication?.status === 'ENDED') {
        throw new Error('An ended broadcast cannot be rescheduled. Create a new tournament publication instead.');
      }
      const schedule = new Date(broadcastScheduleInput);
      if (Number.isNaN(schedule.getTime())) throw new Error('Enter a valid broadcast start time.');
      await setEventSchedule(currentTournament.id, schedule.toISOString(), true);
      setHasPublicSchedule(true);
      setCameraError(null);
      setCameraStatusNote('Event scheduled on the TDTV Guide. No channel has been reserved.');
    } catch (error) {
      setCameraError(error instanceof Error ? error.message : 'Unable to schedule the TDTV broadcast.');
    } finally {
      setIsBroadcastSaving(false);
    }
  };

  const handleCancelSchedule = async () => {
    if (!window.confirm('Remove this event from the public TDTV Guide?')) return;
    setIsBroadcastSaving(true);
    try {
      const schedule = new Date(broadcastScheduleInput);
      if (Number.isNaN(schedule.getTime())) throw new Error('Enter a valid broadcast start time.');
      await setEventSchedule(currentTournament.id, schedule.toISOString(), false);
      setHasPublicSchedule(false);
      setCameraError(null);
      setCameraStatusNote('The public schedule was cancelled.');
    } catch (error) {
      setCameraError(error instanceof Error ? error.message : 'Unable to cancel the public schedule.');
    } finally {
      setIsBroadcastSaving(false);
    }
  };

  const handleConfirmGoLive = async () => {
    if (!tosConfirmChecked) {
      setCameraError('You must agree to the broadcast ToS to go live.');
      return;
    }
    if (!selectedBroadcastChannel) return;

    const publication = buildBroadcastPublication('LIVE');
    if (!publication || !currentTournament?.id) return;
    setIsBroadcastSaving(true);
    try {
      const standardInput = {
        tournamentId: publication.tournamentId,
        channelId: publication.channelId,
        channelNumber: publication.channelNumber,
        tournamentName: publication.tournamentName,
        venueName: publication.venue,
        format: publication.format,
        scheduledStart: new Date().toISOString(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        status: 'LIVE',
        publicInfo: { now: publication.now, next: publication.next, round: publication.round, location: publication.location },
      } as const;
      const start = isStandalone
        ? { eventType: 'STANDALONE_MATCH' as const, match: await getStandaloneMatch(currentTournament.id), target: {
            channelId: publication.channelId, channelNumber: publication.channelNumber,
            timeZone: standardInput.timeZone, expectedUpdatedAt: currentTdtvPublication?.updatedAt
          } }
        : { eventType: 'STANDARD' as const, input: standardInput };
      const { publication: livePublication, activated } = await broadcastController.prepareLive(start);
      setChannelResolution((previous) => previous?.key === channelResolutionKey && previous.channel
        ? { ...previous, channel: { ...previous.channel, channelId: livePublication.channelId,
          channelNumber: livePublication.channelNumber } }
        : previous);
      const oldRelay = broadcastHostSession.relay;
      let cleanupWarning = '';
      if (oldRelay && oldRelay.relaySessionId !== livePublication.relaySessionId) {
        try {
          await broadcastController.closeRelay(oldRelay);
        } catch (error) {
          cleanupWarning = ` Previous relay cleanup failed: ${error instanceof Error ? error.message : 'unknown error'}.`;
        } finally {
          if (liveRelayRef.current === oldRelay) liveRelayRef.current = null;
          if (broadcastHostSession.relay === oldRelay) broadcastHostSession.relay = null;
        }
      }
      broadcastController.activate(livePublication, activePreviewStream
        ? composeLiveMedia(activePreviewStream, liveAudioRef.current) : null);
      if (start.eventType === 'STANDALONE_MATCH' && activated &&
        broadcastHostSession.introducedRelaySessionId !== livePublication.relaySessionId) {
        broadcastHostSession.introducedRelaySessionId = livePublication.relaySessionId;
        updatePlayerIntro(createPlayerIntroduction(start.match.details), true);
      }
      setHostRelaySessionId(livePublication.relaySessionId);
      updateBroadcastConfig((current) => ({
        ...current,
        streamStatus: 'LIVE',
        cameraId: selectedCameraSource?.id ?? current.cameraId
      }));
      setCameraError(null);
      setIsGoLiveConfirmOpen(false);
      playBroadcastSound('start');
      setCameraStatusNote(`Live on channel ${livePublication.channelNumber}. TDTV viewers are connecting to the live feed.${cleanupWarning}`);
    } catch (error) {
      let message = error instanceof Error ? error.message : 'Unable to start the TDTV broadcast.';
      if (message.includes('channel already has an active broadcast')) {
        try {
          await refreshTdtvBroadcastDirectory();
          const blockingBroadcast = getTdtvBroadcastByChannelId(publication.channelId);
          if (blockingBroadcast) {
            message += ` Current channel listing: "${blockingBroadcast.tournamentName}" (${blockingBroadcast.status}). End or cancel that broadcast before publishing another tournament.`;
          }
        } catch (refreshError) {
          const refreshMessage = refreshError instanceof Error ? refreshError.message : 'Unable to load current channel details.';
          message += ` ${refreshMessage}`;
        }
      }
      setCameraError(message);
    } finally {
      setIsBroadcastSaving(false);
    }
  };

  const handleStandbyBroadcast = async () => {
    if (replayClip && !replayClipSavedId && !window.confirm('This captured replay has not been saved. End the broadcast and discard it?')) {
      return;
    }
    if (isReplayAiring) handleReturnToLive();
    if (replayClip && !replayClipSavedId) {
      setReplayClip(null);
      setReplayClipSavedId(null);
    }
    const publication = currentTournament?.id
      ? getOwnedTdtvBroadcastByTournamentId(currentTournament.id)
      : null;
    if (!publication) {
      setCameraError('This tournament has no TDTV publication to return to standby.');
      return;
    }
    setIsBroadcastSaving(true);
    try {
      await broadcastController.standby(publication);
      updatePlayerIntro(null, true);
      setHostRelaySessionId('');
      updateBroadcastConfig((current) => ({ ...current, streamStatus: 'STANDBY' }));
      playBroadcastSound('end');
      setCameraError(null);
      setCameraStatusNote('Broadcast returned to standby.');
    } catch (error) {
      setCameraError(error instanceof Error ? error.message : 'Unable to return the broadcast to standby.');
    } finally {
      setIsBroadcastSaving(false);
    }
  };

  const terminateCurrentBroadcast = async () => {
    const publication = currentTournament?.id
      ? getOwnedTdtvBroadcastByTournamentId(currentTournament.id)
      : null;
    if (!publication) throw new Error('Unable to find the live broadcast. Refresh its status and retry.');
    await broadcastController.terminate(publication, { cancelScheduled: true, releaseMedia: false });
    updatePlayerIntro(null, true);
    if (publication.status === 'SCHEDULED' || publication.status === 'STANDBY') {
      setCameraStatusNote('Scheduled broadcast cancelled.');
    } else {
      playBroadcastSound('end');
      setCameraStatusNote('Broadcast ended.');
    }
    setHostRelaySessionId('');
    updateBroadcastConfig((current) => ({ ...current, streamStatus: 'STANDBY' }));
    setCameraError(null);
  };

  const handleEndOrCancelBroadcast = async () => {
    if (isStandalone && !window.confirm('End this broadcast? Viewers will no longer receive the live stream.')) return;
    if (replayClip && !replayClipSavedId && !window.confirm('This captured replay has not been saved. End the broadcast and discard it?')) {
      return;
    }
    if (isReplayAiring) handleReturnToLive();
    if (replayClip && !replayClipSavedId) {
      setReplayClip(null);
      setReplayClipSavedId(null);
    }
    setIsBroadcastSaving(true);
    try {
      await terminateCurrentBroadcast();
    } catch (error) {
      setCameraError(error instanceof Error ? error.message : 'Unable to update the TDTV broadcast.');
    } finally {
      setIsBroadcastSaving(false);
    }
  };

  const canCreateBracket = !currentTournament.bracketGenerated;
  const isTournamentReadOnly = currentTournament.status === 'COMPLETED';
  const availableLateByes = TournamentEngine.eligibleLateEntryByes(currentTournament);
  const showStartAction = !isStandalone && !isTournamentReadOnly && currentTournament.bracketGenerated && currentTournament.status === 'READY';
  const handleStartTournament = () => {
    startTournament(currentTournament.id);
    setWorkflowTab('BRACKET');
  };
  const workflowHint = isStandalone ? null : showStartAction
    ? 'Next step: start the tournament when players are ready.'
    : isTournamentReadOnly
      ? 'Tournament complete. Setup, bracket, and broadcasting remain available in read-only mode.'
      : canCreateBracket
        ? 'Next step: lock the bracket seeding, then generate the bracket.'
        : currentTournament.status === 'ACTIVE'
          ? 'Tournament is active. Use the Bracket tab to control match winners.'
          : null;
  const workflowTitle =
    workflowTab === 'ROSTER'
      ? 'Draft Roster'
      : workflowTab === 'PAYOUTS'
        ? 'Payout Structure'
        : workflowTab === 'BRACKET'
          ? 'Bracket'
          : 'Broadcast Hub';
  const activeWorkflowTab = WORKFLOW_TABS.find((tab) => tab.value === workflowTab) ?? WORKFLOW_TABS[0];
  const getPlayerName = (playerId: string) => players.find((player) => player.id === playerId)?.displayName ?? 'TBD';
  const getDisplayEntrants = (match: typeof matches[number]) => {
    const baseEntrants: DisplayEntrant[] = (match.entrants || []).slice(0, 2).map((entrantId, index) => ({
      key: `${match.id}-${entrantId}-${index}`,
      playerId: entrantId,
      label: getPlayerName(entrantId),
      isBye: false
    }));
    if (match.state === 'BYE' && baseEntrants.length === 1) {
      return [
        baseEntrants[0],
        {
          key: `${match.id}-bye`,
          playerId: null,
          label: 'BYE',
          isBye: true
        }
      ];
    }
    while (baseEntrants.length < 2) {
      baseEntrants.push({
        key: `${match.id}-tbd-${baseEntrants.length}`,
        playerId: null,
        label: 'TBD',
        isBye: false
      });
    }
    return baseEntrants;
  };
  const focusMatch = carouselMatches.find((match) => match.id === activeBracketMatchId) ?? carouselMatches[0] ?? null;
  const actionableMatchIds = new Set(actionableMatches.map((match) => match.id));
  const focusMatchIndex = focusMatch ? carouselMatches.findIndex((match) => match.id === focusMatch.id) : -1;
  const focusEntrants = focusMatch ? getDisplayEntrants(focusMatch) : [];
  const focusMatchIsActionable = Boolean(
    focusMatch &&
    actionableMatchIds.has(focusMatch.id)
  );
  const focusByeEntrant = focusMatch && focusMatch.state === 'BYE'
    ? focusEntrants.find((entrant) => !entrant.isBye && entrant.playerId) ?? null
    : null;
  const activeProgressRoundMatchCount = activeProgressRound
    ? matches.filter((match) => match.round === activeProgressRound).length
    : 0;
  const tournamentMetaLine = `${formatLabel(currentTournament.format)} • ${players.length} players • ${tableLimit} table${tableLimit === 1 ? '' : 's'}${
    formatRaceSummary(currentTournament) ? ` • ${formatRaceSummary(currentTournament)}` : ''}`;
  const tournamentStatusLabel =
    currentTournament.status === 'ACTIVE'
      ? 'Active'
      : currentTournament.status === 'READY'
        ? 'Ready'
        : currentTournament.status === 'COMPLETED'
          ? 'Complete'
          : 'Draft';
  const tournamentStageLabel = getTournamentStageLabel(
    activeProgressRoundMatchCount,
    currentTournament.status,
    bracketRounds.length > 0
  );
  const entrantHasBye = (matchId: string, entrantId: string) => {
    const match = matches.find((entry) => entry.id === matchId);
    if (!match || match.state !== 'BYE') return false;
    return match.winnerId === entrantId || (match.entrants?.length === 1 && match.entrants[0] === entrantId);
  };
  const bracketGroupTitle = (stage: (typeof matches)[number]['stage'], round: number) => {
    if (stage === 'WINNERS') return `Winners Bracket · Round ${round}`;
    if (stage === 'LOSERS') return `Losers Bracket · Round ${round}`;
    if (stage === 'FINAL') return 'Grand Final';
    if (stage === 'RESET_FINAL') return 'Bracket Reset Final';
    return `Round ${round}`;
  };
  const getDisplayTableForMatch = (matchId: string) => {
    const entry = Object.entries(tableAssignments).find(([, id]) => id === matchId);
    return entry ? Number(entry[0]) : null;
  };
  const broadcastLiveTable =
    broadcastConfig.streamStatus === 'LIVE' && broadcastConfig.cameraId
      ? broadcastConfig.cameraTableMap?.[broadcastConfig.cameraId] ?? null
      : null;
  const isBroadcastLiveTable = (matchId: string) => {
    const tableNumber = getDisplayTableForMatch(matchId);
    return Boolean(tableNumber && broadcastLiveTable && tableNumber === broadcastLiveTable);
  };
  const getCarouselMatchStatusLabel = (matchId: string, state: typeof matches[number]['state']) => {
    if (state === 'BYE') return 'BYE';
    if (state === 'IN_PROGRESS' || actionableMatchIds.has(matchId)) return 'ON TABLE';
    if (state === 'PENDING') return 'WAITING';
    return state.replace(/_/g, ' ');
  };
  const getCarouselMatchStatusTone = (statusLabel: string) => {
    if (statusLabel === 'ON TABLE') return 'live';
    if (statusLabel === 'BYE') return 'next';
    return 'waiting';
  };
  const focusedRacePlan = focusMatch
    ? getModifiedEliminationRacePlan(currentTournament, focusMatch.round)
    : getModifiedEliminationRacePlan(currentTournament, 1);
  const getRaceLabel = (match: typeof matches[number] | null) =>
    currentTournament.format === 'CHIP_TOURNAMENT' || !match ? '' : `Race to ${getMatchRaceTo(currentTournament, match)}`;
  const handleCarouselScroll = () => {
    matchCarouselScrollTracker.onScroll(() => {
      const track = matchCarouselTrackRef.current;
      if (!track || carouselMatches.length === 0) return;
      const trackBounds = track.getBoundingClientRect();
      const trackCenter = trackBounds.left + (trackBounds.width / 2);
      let nearestId: string | null = null;
      let nearestDistance = Number.POSITIVE_INFINITY;

      carouselMatches.forEach((match) => {
        const card = matchCarouselCardRefs.current[match.id];
        if (!card) return;
        const bounds = card.getBoundingClientRect();
        const cardCenter = bounds.left + (bounds.width / 2);
        const distance = Math.abs(trackCenter - cardCenter);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearestId = match.id;
        }
      });

      if (nearestId) setActiveBracketMatchId(nearestId);
    });
  };
  if (standaloneRoute && standaloneLoading) return <main><p role="status">Loading match...</p></main>;
  if (standaloneRoute && standaloneLoadError) return <main><p role="alert">{standaloneLoadError}</p><Link to="/">Return to Dashboard</Link></main>;

  return (
    <div className={`tournament-page${workflowTab === 'BROADCAST' ? ' tournament-page--broadcast' : ''}`}>
      {dataRouter && <BroadcastNavigationGuard
        active={currentTournament.id === id && broadcastConfig.streamStatus === 'LIVE' &&
          currentTdtvPublication?.status !== 'ENDED' && currentTdtvPublication?.status !== 'CANCELLED'}
        endBroadcast={async () => {
          await terminateCurrentBroadcast();
          const relay = liveRelayRef.current;
          if (relay) {
            try {
              await closeBroadcastRelay(relay);
            } finally {
              if (liveRelayRef.current === relay) liveRelayRef.current = null;
            }
          }
        }}
      />}
      <section className="tournament-header-shell">
        {workflowTab !== 'BROADCAST' && <div className="tournament-brand-bar">
          <div className="tournament-brand-lockup">
            <img className="tournament-brand-wordmark" src={getPublicAssetPath('images/tdtv-header-logo.png')} alt="TDTV" />
            <span>Live Billiards Tournaments</span>
          </div>
          <div className="tournament-brand-status">
            <img className="tournament-promethean-logo" src={getPublicAssetPath('images/promethean-header-logo.png')} alt="Promethean Games" />
            {!isStandalone && <span className={`tournament-live-chip tournament-live-chip--${currentTournament.status.toLowerCase()}`}>
              <Play size={14} strokeWidth={2.4} />
              {tournamentStatusLabel}
            </span>}
          </div>
        </div>}

        {!isStandalone && workflowTab !== 'BROADCAST' && <div className="tournament-progress-shell" aria-label="Tournament progress">
          <div className="tournament-progress-copy">
            <span className="tournament-progress-kicker">Tournament Progress</span>
            <div className="tournament-progress-inline">
              <strong>{tournamentStageLabel}</strong>
              <span>{completedCompetitiveMatches} of {competitiveMatches.length} matches complete</span>
            </div>
          </div>
          <div className="tournament-progress-track-shell">
            <div className="tournament-progress-track" aria-hidden="true">
              <span className="tournament-progress-fill" style={{ width: `${bracketProgressPercent}%` }} />
            </div>
            <div className="tournament-progress-meta">
              <span>{tournamentStatusLabel}</span>
              <strong>{bracketProgressPercent}%</strong>
            </div>
          </div>
        </div>}

        <div className="tournament-header">
          <div className="tournament-title-block">
            <div className="tournament-title-row">
              <div>
                {workflowTab !== 'BROADCAST' && <span className="tournament-kicker">{activeWorkflowTab.label}</span>}
                <h1 className="tournament-title">{currentTournament.name}</h1>
                {!isStandalone && workflowTab !== 'BROADCAST' && <p className="tournament-subtitle">{tournamentMetaLine}</p>}
              </div>
              {workflowTab === 'BROADCAST' ? <span className="broadcast-state-pill">
                {broadcastConfig.streamStatus === 'LIVE' ? 'OUTPUT ENABLED' : 'INACTIVE'}
              </span> : !isStandalone && <div className="tournament-prize-panel">
                <span className="tournament-prize-label">Prize Pool</span>
                <strong>{currencyFormatter.format(projectedPrizePool)}</strong>
                <small>Based on entry less green fee</small>
              </div>}
            </div>
            {!isStandalone && workflowTab !== 'BROADCAST' && <div className="tournament-summary-meta">
              <span>{formatLabel(currentTournament.format)}</span>
              <span>{players.length} players</span>
              <span>{tableLimit} tables</span>
              {currentTournament.isTemplate ? <span>Template</span> : null}
            </div>}
          </div>
        </div>
      </section>

      {error && (
        <div className="error-message">
          {error}
          <button className="secondary-action" onClick={clearError}>Dismiss</button>
        </div>
      )}

      {!isStandalone && currentTournament.status === 'COMPLETED' && !payoutGroupsMatchResults && (
        <p role="alert">Individual payout standings are unavailable because the placement groups could not be verified against the completed bracket. Review the payout preview before distributing funds.</p>
      )}
      {!isStandalone && currentTournament.status === 'COMPLETED' && payoutLeaderboard.length > 0 && (
        <section className="tournament-complete-card" aria-live="polite">
          <div className="complete-header">
            <div>
              <span className="complete-kicker">Tournament Complete</span>
              <h2 className="complete-title">Final Leaderboard</h2>
            </div>
            <div className="complete-pool">
              <span className="label">Total paid out</span>
              <strong>{currencyFormatter.format(totalPrizePool)}</strong>
            </div>
          </div>

          <div className="winner-spotlight">
            <div className="winner-rank">1st</div>
            <div className="winner-details">
              <h3>{payoutLeaderboard[0]?.displayName ?? 'Champion'}</h3>
              <p>{payoutLeaderboard[0]?.wins ?? 0}W - {payoutLeaderboard[0]?.losses ?? 0}L</p>
            </div>
            <div className="winner-payout">{currencyFormatter.format(payoutLeaderboard[0]?.payout ?? 0)}</div>
          </div>

          <div className="placement-list">
            {payoutLeaderboard.slice(1).map((entry) => (
              <div key={`${entry.position}-${entry.displayName}`} className="placement-row">
                <div className="placement-rank">{entry.position}</div>
                <div className="placement-player">
                  <strong>{entry.displayName}</strong>
                  <span>{entry.wins}W - {entry.losses}L</span>
                </div>
                <div className="placement-payout">{currencyFormatter.format(entry.payout)}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="workflow-card">
        <div className="workflow-header">
          {workflowTab !== 'BROADCAST' && <div className="workflow-header-copy">
            <span className="workflow-kicker">{activeWorkflowTab.detail}</span>
            <h2 className="section-title">{workflowTitle}</h2>
          </div>}
          <div className="workflow-header-action">
            {!isTournamentReadOnly && showStartAction ? (
              <button className="start-action-pulse" onClick={handleStartTournament}>
                Start Tournament
              </button>
            ) : null}
          </div>
        </div>
        {workflowHint && <p className="workflow-hint">{workflowHint}</p>}

        {!isStandalone && <div className="workflow-tabs" role="tablist" aria-label="Tournament workflow">
          {WORKFLOW_TABS.map((tab) => {
            const Icon = tab.icon;
            const isDisabled = tab.value === 'BRACKET' ? !canAccessBracketTab : false;
            return (
              <button
                key={tab.value}
                type="button"
                className={`workflow-tab ${workflowTab === tab.value ? 'active' : ''}`}
                onClick={() => setWorkflowTab(tab.value)}
                disabled={isDisabled}
              >
                <span className="workflow-tab-icon">
                  <Icon size={18} strokeWidth={2.2} />
                </span>
                <span className="workflow-tab-copy">
                  <strong>{tab.label}</strong>
                  <small>{tab.detail}</small>
                </span>
              </button>
            );
          })}
        </div>}

          {workflowTab === 'ROSTER' && (
            <div className="roster-builder">
              {!isTournamentReadOnly && isSupabaseConfigured && currentTournament.sync && <>
                <RegistrationManager
                  key={currentTournament.id}
                  tournamentId={currentTournament.id}
                  players={players}
                  bracketGenerated={currentTournament.bracketGenerated}
                  onRosterChange={(updated) => updateTournament(currentTournament.id, { players: updated })}
                />
                <details>
                  <summary>Personal player links (legacy)</summary>
                  <ParticipantStatusLink tournamentId={currentTournament.id} players={players} />
                </details>
              </>}
              <form onSubmit={(event) => void handleAddPlayer(event)} className="add-player-form">
                <input
                  type="text"
                  className="player-input"
                  placeholder="Player name"
                  value={newPlayerName}
                  onChange={(e) => { setNewPlayerName(e.target.value); setDuplicatePlayerName(false); }}
                  aria-describedby={duplicatePlayerName ? 'duplicate-player-name' : undefined}
                  disabled={isTournamentReadOnly || (currentTournament.bracketGenerated && availableLateByes.length === 0)}
                />
                <input
                  type="email"
                  className="player-input"
                  placeholder="Player email (optional for account)"
                  value={newPlayerEmail}
                  onChange={(event) => setNewPlayerEmail(event.target.value)}
                  autoComplete="email"
                  disabled={isTournamentReadOnly || (currentTournament.bracketGenerated && availableLateByes.length === 0)}
                />
                {currentTournament.bracketGenerated && !isTournamentReadOnly && (
                  <label>
                    Select BYE opponent
                    <select aria-label="Select BYE opponent" value={lateByeId} onChange={(event) => setLateByeId(event.target.value)}>
                      <option value="">Choose an available BYE</option>
                      {availableLateByes.map((bye) => (
                        <option key={bye.id} value={bye.id}>
                          {players.find((player) => player.id === bye.entrants[0])?.displayName ?? 'Unknown player'} - opening match {bye.slot + 1}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button type="submit" className="primary-action" disabled={isTournamentReadOnly || (currentTournament.bracketGenerated && (!lateByeId || !availableLateByes.some((bye) => bye.id === lateByeId)))}>
                  Add Player
                </button>
              </form>
              {currentTournament.bracketGenerated && !isTournamentReadOnly && <p>
                {availableLateByes.length ? 'Late entrants replace the selected BYE; normal entry and green fees apply.' : 'No eligible BYE slots remain. Started or completed downstream matches cannot be changed.'}
              </p>}
              {playerRegistrationError && <div className="duplicate-player-notice" role="alert">{playerRegistrationError}</div>}
              {playerRegistrationNotice && <div className="duplicate-player-notice" role="status">{playerRegistrationNotice}</div>}

              {duplicatePlayerName && !isTournamentReadOnly && (
                <div className="duplicate-player-notice" id="duplicate-player-name" role="alert">
                  <p>A player named <strong>{newPlayerName.trim()}</strong> is already on the roster. Add a last name to distinguish them, or use a number.</p>
                  <button type="button" className="secondary-action" onClick={() => void handleAddNumberedPlayer()}>
                    Add as {getNumberedRosterName(players.map((player) => player.displayName), newPlayerName)}
                  </button>
                </div>
              )}

              <div className="player-list">
                {rosterDisplayIds.map((playerId) => {
                  const player = players.find((item) => item.id === playerId);
                  if (!player) return null;
                  const playerIdentityMode = player.identityMode ?? 'UNRESOLVED';

                  return (
                    <div key={player.id} className="player-item">
                      <div className="player-info identity-layout">
                        <div className="player-headline">
                          <span className="seed-index">#{player.entryOrder ?? player.seed}</span>
                          <span className="player-name">{player.displayName}</span>
                        </div>
                        <div className="player-identity-meta">
                          <span className={`player-identity-badge player-identity-badge--${playerIdentityMode.toLowerCase()}`}>
                            {playerIdentityMode === 'UNRESOLVED'
                              ? canUsePlayerIdentity
                                ? 'Needs identity choice'
                                : 'Local-only entry'
                              : playerIdentityMode === 'LINKED'
                                ? `Linked ID: ${player.universalProfileId ?? 'N/A'}`
                                : 'Local-only entry'}
                          </span>
                          {canUsePlayerIdentity && (!currentTournament.bracketGenerated || playerIdentityMode !== 'LINKED') && !isTournamentReadOnly && (
                            <button
                              type="button"
                              className="small-action-btn"
                              onClick={() =>
                                setIdentityPromptOpenByPlayerId((current) => ({
                                  ...current,
                                  [player.id]: !current[player.id]
                                }))
                              }
                            >
                              {identityPromptOpenByPlayerId[player.id] ? 'Hide ID Options' : 'Set ID'}
                            </button>
                          )}
                        </div>
                        {canUsePlayerIdentity && (!currentTournament.bracketGenerated || playerIdentityMode !== 'LINKED') && !isTournamentReadOnly && identityPromptOpenByPlayerId[player.id] && (
                          <div className="player-identity-prompt">
                            <p>
                              Is this <strong>{player.displayName}</strong> from existing player records, should we create a new player profile, or keep local-only?
                            </p>
                            <input
                              type="email"
                              className="player-input"
                              placeholder="Email (required to create or link account)"
                              value={identityEmailByPlayerId[player.id] ?? ''}
                              onChange={(event) =>
                                setIdentityEmailByPlayerId((current) => ({ ...current, [player.id]: event.target.value }))
                              }
                              autoComplete="email"
                            />
                            <div className="player-identity-actions">
                              <button
                                type="button"
                                className="small-action-btn"
                                onClick={() => {
                                  const match = findUniversalPlayerProfileByName(player.displayName);
                                  if (match) void handleRegisterPlayerAccount(player.id, match.id);
                                  else setPlayerRegistrationError(`No existing profile found for "${player.displayName}". Create a new player profile instead.`);
                                }}
                              >
                                Link Existing Account
                              </button>
                              <button
                                type="button"
                                className="small-action-btn"
                                onClick={() => {
                                  const profile = createUniversalPlayerProfile(player.displayName);
                                  void handleRegisterPlayerAccount(player.id, profile.id);
                                }}
                              >
                                Create & Register Account
                              </button>
                              <button
                                type="button"
                                className="small-action-btn"
                                onClick={() => handleSetPlayerLocalOnly(player.id)}
                              >
                                No, Keep Local-Only
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="player-actions">
                        {!currentTournament.bracketGenerated && !isTournamentReadOnly && (
                          <button className="danger-action" onClick={() => removePlayer(currentTournament.id, player.id)}>
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {workflowTab === 'PAYOUTS' && (
            <div className="summary-grid">
              {players.length === 0 && (
                <div className="payout-override">
                  <h3>Roster required</h3>
                  <p>Add players in the roster tab to generate payout structure totals.</p>
                </div>
              )}
              <div className="brief-panels">
                <article className="brief-panel">
                  <h3>Event Snapshot</h3>
                  <div className="brief-rows">
                    <div className="brief-row"><span>Format</span><strong>{formatLabel(currentTournament.format)}</strong></div>
                    <div className="brief-row"><span>Seeding</span><strong>{formatLabel(currentTournament.bracketGenerated ? currentTournament.seedingMethod : seedingMode)}</strong></div>
                    <div className="brief-row"><span>Players</span><strong>{players.length}</strong></div>
                    <div className="brief-row"><span>Tables</span><strong>{currentTournament.tableCount || 'Not set'}</strong></div>
                    <div className="brief-row"><span>Payout positions</span><strong>{currentTournament.payoutPositions}</strong></div>
                    <div className="brief-row"><span>Field paid</span><strong>{players.length ? `${Math.round((payoutPositionsInput / players.length) * 100)}%` : '—'}</strong></div>
                  </div>
                </article>

                <article className="brief-panel">
                  <h3>Financial Snapshot</h3>
                  <div className="brief-rows">
                    <div className="brief-row"><span>Net distributable prize pool</span><strong>{currencyFormatter.format(payoutPreview.totalPool)}</strong></div>
                    <div className="brief-row"><span>Total entry / player</span><strong>{currencyFormatter.format(totalEntryPerPlayer)}</strong></div>
                    <div className="brief-row"><span>Green fee / player</span><strong>{currencyFormatter.format(greenFeePerPlayer)}</strong></div>
                    <div className="brief-row"><span>Prize contribution / player</span><strong>{currencyFormatter.format(prizeContributionPerPlayer)}</strong></div>
                    <div className="brief-row"><span>Gross entry revenue</span><strong>{currencyFormatter.format(totalCollected)}</strong></div>
                    <div className="brief-row"><span>Deductions (green fees and other)</span><strong>{currencyFormatter.format(totalGreenFees + (currentTournament.deductions ?? 0))}</strong></div>
                    <div className="brief-row"><span>Added money</span><strong>{currencyFormatter.format(currentTournament.addedMoney ?? 0)}</strong></div>
                  </div>
                  <label className="control-group">
                    <span>Added money</span>
                    <input type="number" min={0} step="0.01" value={currentTournament.addedMoney ?? 0}
                      onChange={(event) => updateTournament(currentTournament.id, { addedMoney: Number(event.target.value) })} />
                  </label>
                  <label className="control-group">
                    <span>Other deductions</span>
                    <input type="number" min={0} step="0.01" value={currentTournament.deductions ?? 0}
                      onChange={(event) => updateTournament(currentTournament.id, { deductions: Number(event.target.value) })} />
                  </label>
                </article>
              </div>

              <div className="summary-payouts">
                <h3>Payouts</h3>
                <p>Each payout except first is rounded half-up to whole dollars; the adjustment is applied to first place.</p>
                {!payoutPreview.calculation ? (
                  <p>Add players to calculate payouts.</p>
                ) : !payoutPreview.calculation.ok ? (
                  <p role="alert">{payoutPreview.calculation.error}</p>
                ) : (
                  <div className="payout-lines">
                    {payoutPreview.calculation.groups.map((group) => (
                        <div key={group.firstPosition} className="payout-line">
                          <span>#{group.firstPosition}{group.recipients > 1 ? `–${group.firstPosition + group.recipients - 1}` : ''} • {group.recipients} recipient{group.recipients === 1 ? '' : 's'} • {currencyFormatter.format(group.individualCents / 100)} each</span>
                          <strong>{currencyFormatter.format(group.totalCents / 100)}</strong>
                        </div>
                      ))}
                    <div className="payout-line"><span>First-place adjustment</span><strong>{currencyFormatter.format(payoutPreview.calculation.firstAdjustmentCents / 100)}</strong></div>
                    <div className="payout-line"><span>Total distributed</span><strong>{currencyFormatter.format(payoutPreview.calculation.totalCents / 100)}</strong></div>
                    <div className="payout-line"><span>Remaining balance</span><strong>{currencyFormatter.format(0)}</strong></div>
                  </div>
                )}
              </div>

              <div className="payout-override">
                <button
                  type="button"
                  className="payout-accordion-trigger"
                  onClick={() => setIsPayoutOverrideOpen((current) => !current)}
                  aria-expanded={isPayoutOverrideOpen}
                  aria-controls="payout-override-panel"
                >
                  <span className="payout-accordion-copy">
                    <strong>Payout Structure Override</strong>
                    <small>{currentTournament.payoutPositions} positions • {payoutShareTotal}% allocated</small>
                  </span>
                  <span className="payout-accordion-chevron" aria-hidden="true">{isPayoutOverrideOpen ? '▲' : '▼'}</span>
                </button>

                {isPayoutOverrideOpen && (
                  <div id="payout-override-panel" className="payout-accordion-panel">
                    <p>
                      View-only payout breakdown is generated from player count and setup fees. You can override the number
                      of paid positions before start, and during active play with confirmation.
                    </p>
                    <div className="payout-override-controls">
                      <label className="control-group">
                        <span>Pay top N positions</span>
                        <input
                          type="number"
                          min={1}
                          max={Math.max(1, Math.min(players.length || 1, getTournamentPayoutPositionLimit(accessTier) ?? Infinity))}
                          value={payoutPositionsInput}
                          onChange={(event) => {
                            setPayoutSaveNotice('');
                            setPayoutPositionsInput(
                              Math.max(1, Math.min(
                                players.length || 1,
                                getTournamentPayoutPositionLimit(accessTier) ?? Infinity,
                                Math.floor(Number(event.target.value) || 1)
                              ))
                            );
                          }}
                          disabled={players.length === 0}
                        />
                      </label>
                      <button type="button" className="secondary-action" onClick={handleApplyPayoutOverride} disabled={players.length === 0}>
                        {currentTournament.status === 'ACTIVE' ? 'Override During Live Tournament' : 'Apply Payout Structure'}
                      </button>
                    </div>

                    <div className="payout-rainbow-board" aria-label="Winner share sliders">
                      <div className="payout-rainbow-head">
                        <strong>Winner Share Sliders</strong>
                        <span className={`share-total ${payoutShareTotal === 100 ? 'valid' : 'invalid'}`}>
                          Total {payoutShareTotal}%
                        </span>
                      </div>
                      {payoutShareDraft.map((share, index) => (
                        <div key={`share-${index}`} className={`share-row share-row--${(index % 6) + 1}`}>
                          <WinnerShareLabel
                            position={index + 1}
                            share={share}
                            amount={payoutPreview.payouts[index]?.amount}
                            formatter={currencyFormatter}
                          />
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={PAYOUT_PERCENT_STEP}
                            value={share}
                            onChange={(event) => updateShareAtIndex(index, Number(event.target.value || 0))}
                            disabled={players.length === 0 || payoutShareDraft.length === 1}
                          />
                          <input
                            className="share-percent-input"
                            type="number"
                            min={0}
                            max={100}
                            step={PAYOUT_PERCENT_STEP}
                            value={share}
                            onChange={(event) => updateShareAtIndex(index, Number(event.target.value || 0))}
                            disabled={players.length === 0 || payoutShareDraft.length === 1}
                            aria-label={`Payout share for place ${index + 1}`}
                          />
                        </div>
                      ))}
                      <p>Shares are rounded to whole dollars; the remaining balance goes to first place, including any cents in the prize pool.</p>
                      <button type="button" className="primary-action share-apply-btn" onClick={handleApplyShareOverride} disabled={players.length === 0}>
                        {currentTournament.status === 'ACTIVE' ? 'Apply Live Share Override' : 'Apply Share Overrides'}
                      </button>
                      {payoutSaveNotice && <p className="payout-save-notice" role="status">{payoutSaveNotice}</p>}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {(workflowTab === 'BROADCAST' || broadcastHubOpened || isReplayAiring || broadcastConfig.streamStatus === 'LIVE') && (
            <div className="broadcast-tab" hidden={workflowTab !== 'BROADCAST'}>
              {isStandalone && currentTournament.id === id && <div className="broadcast-scoring"><StandaloneMatchScoring key={id} id={id}
                canEdit={!currentTdtvPublication || currentTdtvPublication.status === 'SCHEDULED'}
                onMatchChange={setPreviewStandaloneMatch} /></div>}
              {currentTournament.eventType === 'STANDALONE_MATCH' && currentTournament.matches.length === 1 && (
                <p className="broadcast-match-label">Table 1: {currentTournament.matches[0].entrants.map(getPlayerName).join(' vs. ')}</p>
              )}
              {!isPayingMember ? (
                <div className="broadcast-upgrade-card broadcast-upgrade-card--basic">
                  <div className="broadcast-upgrade-hero">
                    <div className="broadcast-upgrade-copy">
                      <span className="broadcast-upgrade-kicker">
                        <Crown size={18} />
                        Pro & higher
                      </span>
                      <h3>
                        <span>Take it</span>
                        <strong>LIVE</strong>
                      </h3>
                      <p>Upgrade to unlock the energetic tournament broadcast layer without burying what each plan really gets you.</p>
                      <div className="broadcast-upgrade-callout">
                        Pro unlocks in-room broadcast tools. <strong>Pro+</strong> is the tier that adds TDTV / TV Guide placement.
                      </div>
                    </div>

                    <div className="broadcast-upgrade-stage" aria-hidden="true">
                      <div className="broadcast-upgrade-stage-top">
                        <span className="broadcast-upgrade-live-pill">LIVE</span>
                      </div>
                      <div className="broadcast-upgrade-stage-camera">
                        <Camera size={22} />
                        <span>Table 3</span>
                      </div>
                      <div className="broadcast-upgrade-scoreboard">
                        <div className="broadcast-upgrade-scoreboard-player broadcast-upgrade-scoreboard-player--red">
                          <span>Carter</span>
                          <strong>2</strong>
                        </div>
                        <div className="broadcast-upgrade-scoreboard-player broadcast-upgrade-scoreboard-player--blue">
                          <span>Nguyen</span>
                          <strong>4</strong>
                        </div>
                      </div>
                      <p className="broadcast-upgrade-tag">Same game. Bigger audience.</p>
                    </div>
                  </div>

                  <div className="broadcast-upgrade-feature-list">
                    {BROADCAST_UPSELL_FEATURES.map((feature) => {
                      const Icon = feature.icon;
                      return (
                        <div key={feature.title} className="broadcast-upgrade-feature">
                          <span className="broadcast-upgrade-feature-icon">
                            <Icon size={22} />
                          </span>
                          <div className="broadcast-upgrade-feature-copy">
                            <strong>{feature.title}</strong>
                            <span>{feature.detail}</span>
                          </div>
                          <ArrowRight size={20} className="broadcast-upgrade-feature-arrow" />
                        </div>
                      );
                    })}
                  </div>

                  <Link to="/account?section=billing&offer=broadcast" className="broadcast-upgrade-cta">
                    <span>Compare Pro plans</span>
                    <strong>From $4.99/mo</strong>
                    <ArrowRight size={28} />
                  </Link>
                  <div className="broadcast-upgrade-footer">More control. More exposure. A bigger game.</div>
                </div>
              ) : (
                <>
                  <div className="broadcast-production">
                  <article className="broadcast-preview-wide">
                    <div className="broadcast-preview-wide-head">
                      <h3>Broadcast Preview</h3>
                      <span className="broadcast-state-pill">
                        {broadcastConfig.streamStatus === 'LIVE' ? 'OUTPUT ENABLED' : 'INACTIVE'}
                      </span>
                    </div>
                    {currentTdtvPublication && ['LIVE', 'INTERRUPTED'].includes(currentTdtvPublication.status) && <details className="broadcast-advanced">
                      <summary>Connection health and diagnostics</summary>
                      <BroadcastHeartbeatHealth publication={currentTdtvPublication} onReconnect={() => {
                        const relay = liveRelayRef.current;
                        liveRelayRef.current = null;
                        void (async () => {
                          try {
                            if (relay) await closeBroadcastRelay(relay);
                            setRelayRetryVersion((version) => version + 1);
                          } catch (error) {
                            setCameraError(error instanceof Error ? error.message : 'Unable to reconnect the TDTV relay.');
                          }
                        })();
                      }} />
                      <WebrtcDiagnosticsPanel role="director" value={relayHealth} />
                    </details>}
                    <div className={`broadcast-fullscreen-shell ${previewFullscreen.expanded ? 'broadcast-fullscreen-shell--expanded' : ''}`} ref={previewShellRef}>
                      <BroadcastPreviewStage
                        videoRef={previewVideoRef}
                        stageRef={previewStageRef}
                        videoActive={previewVideoActive}
                        onVideoActiveChange={setPreviewVideoActive}
                        emptyTitle={cameraConnectionState === 'CONNECTED' || activePreviewStream
                          ? 'Camera connected; waiting for video' : 'Broadcast preview inactive'}
                        emptyDetail={activePreviewStream
                          ? 'A live video track has not started playback yet.'
                          : 'Connect a camera and map it to a table to preview the active feed.'}
                        frame={activePreviewOverlay}
                        tdLogos={tdLogos}
                        intro={isReplayAiring ? null : playerIntro}
                        standaloneMode={isStandalone}
                        isReplay={isReplayAiring}
                        replayScore={isReplayAiring ? replayPreviewMetadata?.standalone ?? null : null}
                        standalone={previewStandaloneMatch && previewStandaloneMatch.tournamentId === id ? {
                          tournamentId: previewStandaloneMatch.tournamentId,
                          version: previewStandaloneMatch.version,
                          data: { ...projectPublicStandaloneMatch(previewStandaloneMatch.details, previewStandaloneMatch.score), status: previewStandaloneMatch.status }
                        } : null}
                      />
                      <button
                        type="button"
                        className="preview-fullscreen-toggle"
                        onClick={() => void previewFullscreen.toggle()}
                        aria-pressed={previewFullscreen.isFullscreen}
                      >
                        <Expand size={16} aria-hidden="true" />
                        {previewFullscreen.isFullscreen ? 'Exit full screen' : 'Full screen'}
                      </button>
                      {previewFullscreen.error && <div className="preview-fullscreen-error" role="alert">{previewFullscreen.error}</div>}
                    </div>
                    <div className="broadcast-preview-meta">
                      <span>
                        Channel: {isSupabaseConfigured
                          ? (channelResolution?.key === channelResolutionKey && channelResolution.channel
                            ? channelResolution.channel.channelNumber : 'Not resolved')
                          : selectedBroadcastChannel ? formatChannelOptionLabel(selectedBroadcastChannel) : 'No eligible channel'}
                      </span>
                      <span>Camera table: {activeCameraTable ? `Table ${activeCameraTable}` : 'Not mapped'}</span>
                      <span title={viewerCount.error || undefined}>
                        Viewers: {viewerCount.count === null ? 'Unavailable' : viewerCount.count}
                      </span>
                    </div>
                    <div className="broadcast-readiness-panel">
                      {broadcastReadinessChecklist.map((item) => (
                        <span key={item.id} className={`broadcast-readiness-chip ${item.ready ? 'ready' : 'blocked'}`}>
                          {item.ready ? 'Ready' : 'Needed'} • {item.label}
                        </span>
                      ))}
                    </div>
                  </article>

                  {connectedCameraSources.length > 0 && <div className="broadcast-camera-thumbnails" aria-label="Connected cameras">
                    {connectedCameraSources.map((camera) => <CameraThumbnail key={camera.id}
                      name={camera.name}
                      stream={phoneCameraSessions.find((session) => session.cameraId === camera.id)?.stream ??
                        (broadcastConfig.cameraId === camera.id ? activePreviewStream : null)}
                      selected={broadcastConfig.cameraId === camera.id}
                      onSelect={() => handleSelectBroadcastCamera(camera.id)} />)}
                  </div>}

                  <div className="camera-route-row camera-broadcast-actions broadcast-primary-actions">
                    {isStandalone && <button type="button" className="secondary-action" onClick={() => void handlePlayerIntro()}
                      disabled={introBusy || (isReplayAiring && !playerIntro)}>
                      {playerIntro ? 'Hide Player Intro' : 'Show Player Intro'}
                    </button>}
                    {isStandalone && broadcastConfig.streamStatus !== 'LIVE' && <span>Preview only — not broadcast.</span>}
                    <button type="button" className="primary-action" onClick={handleGoLiveToChannel}
                      disabled={!canGoLive || isTournamentReadOnly || isBroadcastSaving}>Go live to TDTV channel</button>
                    <button type="button" className="secondary-action" onClick={handleStandbyBroadcast}
                      disabled={broadcastConfig.streamStatus !== 'LIVE' || isBroadcastSaving}>
                      {isTournamentReadOnly ? 'End stream' : 'Return to standby'}
                    </button>
                    {currentTdtvPublication &&
                      currentTdtvPublication.status !== 'ENDED' &&
                      currentTdtvPublication.status !== 'CANCELLED' && (
                      <button type="button" className="secondary-action danger-action"
                        onClick={() => void handleEndOrCancelBroadcast()}
                        disabled={(!isStandalone && isTournamentReadOnly) || isBroadcastSaving}>
                        {currentTdtvPublication.status === 'SCHEDULED' || currentTdtvPublication.status === 'STANDBY'
                          ? 'Cancel listing' : 'End broadcast'}
                      </button>
                    )}
                    <button type="button" className="secondary-action" onClick={() => setBroadcastSoundsMuted((muted) => !muted)}>
                      {broadcastSoundsMuted ? 'Enable sound effects' : 'Mute sound effects'}
                    </button>
                  </div>
                  </div>

                  <div className="broadcast-grid">
                    <article className="broadcast-panel">
                      <div className="camera-setup-head">
                        <h3>Camera Hub</h3>
                        <button
                          type="button"
                          className="camera-tip-btn"
                          title="Camera phone and laptop must be on the same local network."
                          aria-label="Network setup tip"
                        >
                          i
                        </button>
                      </div>

                      <small className="camera-tier-limit">
                        {maxCameraFeeds === null
                          ? `Multi-camera support is enabled on your tier (${connectedFeedCount} connected).`
                          : `Feed limit: ${maxCameraFeeds} camera${maxCameraFeeds === 1 ? '' : 's'} on your tier (${connectedFeedCount} connected).`}
                      </small>

                      <div className="camera-status-grid">
                        <div className={`camera-status-chip ${hasConnectedCameraFeed ? 'active' : ''}`}>
                          Camera {hasConnectedCameraFeed ? 'connected' : 'disconnected'}
                        </div>
                        <div className={`camera-status-chip ${phoneCameraSessions.length > 0 ? 'active' : ''}`}>
                            Pairing {phoneCameraSessions.length > 0 ? `${phoneCameraSessions.length}/${MAX_REMOTE_PHONE_CAMERAS} paired` : 'offline'}
                        </div>
                        <div className={`camera-status-chip ${broadcastConfig.streamStatus === 'LIVE' ? 'active' : ''}`}>
                          Output {broadcastConfig.streamStatus === 'LIVE' ? 'enabled' : 'standby'}
                        </div>
                      </div>
                      {connectedCameraSources.length > 0 ? (
                        <label className="control-group camera-broadcast-source">
                          <span>On-air camera</span>
                          <select
                            value={
                              connectedCameraSources.some((camera) => camera.id === broadcastConfig.cameraId)
                                ? broadcastConfig.cameraId
                                : connectedCameraSources[0].id
                            }
                            onChange={(event) => handleSelectBroadcastCamera(event.target.value)}
                          >
                            {connectedCameraSources.map((camera) => (
                              <option key={`on-air-${camera.id}`} value={camera.id}>
                                {camera.name}{camera.type === 'NETWORK' ? ' • Network' : ''}
                              </option>
                            ))}
                          </select>
                          <small>Switch the broadcast output between connected cameras.</small>
                        </label>
                      ) : null}

                      <div className="camera-control-deck">
                        <BroadcastMicrophoneControls onChange={handleMicrophoneChange} onMuteChange={invalidateReplayAudio} initialUseCameraAudio />
                        <div className="camera-mode-grid" role="group" aria-label="Camera source type">
                          <button
                            type="button"
                            className={`camera-mode-tile ${cameraInputMode === 'QR' ? 'active' : ''}`}
                            aria-pressed={cameraInputMode === 'QR'}
                            onClick={() => handleSelectCameraInputMode('QR')}
                          >
                            <strong>QR Pair</strong>
                            <span>Phone camera</span>
                          </button>
                          <button
                            type="button"
                            className={`camera-mode-tile ${cameraInputMode === 'USB' ? 'active' : ''}`}
                            aria-pressed={cameraInputMode === 'USB'}
                            onClick={() => handleSelectCameraInputMode('USB')}
                          >
                            <strong>USB</strong>
                            <span>Webcam or capture</span>
                          </button>
                          <button
                            type="button"
                            className={`camera-mode-tile ${cameraInputMode === 'NETWORK' ? 'active' : ''}`}
                            aria-pressed={cameraInputMode === 'NETWORK'}
                            onClick={() => handleSelectCameraInputMode('NETWORK')}
                            disabled={!canUseNetworkCamera}
                          >
                            <strong>Network</strong>
                            <span>Pro+ and above</span>
                          </button>
                        </div>

                        {cameraInputMode === 'QR' && (
                          <div className="camera-pairing-shell">
                            <div className="camera-pairing-head">
                              <strong>Pair up to {MAX_REMOTE_PHONE_CAMERAS} phone cameras</strong>
                              <span>{cameraPairStatus}</span>
                            </div>
                            <div className="camera-pairing-row">
                              <button
                                type="button"
                                className="secondary-action camera-pairing-generate"
                                onClick={() => void handleStartRemotePairing()}
                                disabled={
                                  isRemotePairConnecting ||
                                  !canUseQrCamera ||
                                  phoneCameraSessions.length >= MAX_REMOTE_PHONE_CAMERAS ||
                                  (maxCameraFeeds !== null &&
                                    connectedFeedCount + phoneCameraSessions.filter((session) => session.status !== 'connected').length >= maxCameraFeeds)
                                }
                              >
                                {isRemotePairConnecting
                                  ? 'Starting…'
                                  : phoneCameraSessions.length > 0
                                    ? 'Generate another QR code'
                                    : 'Generate QR code'}
                              </button>
                            </div>
                            {phoneCameraSessions.length > 0 ? (
                              <div className="camera-pairing-session-list">
                                {phoneCameraSessions.map((session, index) => {
                                  const cameraNumber = Number(session.cameraId.replace('remote-phone-', '')) || index + 1;
                                  const pairUrl = getAppRouteUrl(`/camera-link/${session.pairCode}`);
                                  return (
                                    <div key={session.cameraId} className={`camera-pairing-active camera-pairing-active--${session.status}`}>
                                      {phonePairQrDataUrls[session.cameraId] ? (
                                        <div className="camera-qr-shell">
                                          <img src={phonePairQrDataUrls[session.cameraId]} alt={`QR code for Phone Camera ${cameraNumber}`} />
                                        </div>
                                      ) : null}
                                      <div className="camera-pairing-code">
                                        <b className="camera-pairing-camera-title">Phone Camera {cameraNumber}</b>
                                        <small>{session.status === 'connected' ? 'Connected and receiving video.' : session.error ?? `Scan this unique code to pair Camera ${cameraNumber}.`}</small>
                                        <div className="camera-device-status" aria-label={`Phone Camera ${cameraNumber} device status`}>
                                          <span>Battery: {session.deviceStatus?.batteryPercent != null ? `${session.deviceStatus.batteryPercent}%` : 'Unavailable'}</span>
                                          <span>Wi-Fi signal: {session.deviceStatus?.wifiSignalLevel != null ? `${session.deviceStatus.wifiSignalLevel}/4` : 'Unavailable'}</span>
                                        </div>
                                        {!isStandalone && <label className="control-group camera-inline-table-map">
                                          <span>Table coverage</span>
                                          <select
                                            value={broadcastConfig.cameraTableMap?.[session.cameraId] ?? 1}
                                            onChange={(event) => assignCameraToTable(session.cameraId, Number(event.target.value))}
                                          >
                                            {tableOptions.map((tableNumber) => (
                                              <option key={`${session.cameraId}-table-${tableNumber}`} value={tableNumber}>
                                                Table {tableNumber}
                                              </option>
                                            ))}
                                          </select>
                                        </label>}
                                        <strong>{session.pairCode}</strong>
                                        <div className="camera-pairing-row">
                                          <button
                                            type="button"
                                            className="small-action-btn"
                                            onClick={() => {
                                              void navigator.clipboard?.writeText(pairUrl).then(() => setCameraPairStatus(`Phone Camera ${cameraNumber} link copied.`)).catch(() => setCameraPairStatus('Copy failed. Scan the QR code instead.'));
                                            }}
                                          >
                                            Copy link
                                          </button>
                                          <button
                                            type="button"
                                            className={`small-action-btn ${broadcastConfig.cameraId === session.cameraId ? 'active' : ''}`}
                                            onClick={() => handleSelectPhoneCamera(session.cameraId)}
                                          >
                                            {broadcastConfig.cameraId === session.cameraId ? 'On-air camera' : 'Use for broadcast'}
                                          </button>
                                          <button type="button" className="small-action-btn" onClick={() => void stopRemotePhoneCameraSession(session.cameraId)}>
                                            Disconnect
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <div className="camera-pairing-empty">
                                <strong>No phone cameras paired</strong>
                                <small>Generate a QR code for each phone, then assign its table.</small>
                              </div>
                            )}
                          </div>
                        )}

                        {cameraInputMode === 'USB' && canUseUsbCamera && (
                          <>
                            <div className="camera-source-row">
                              <label className="control-group camera-source-field">
                                <span>USB/Webcam</span>
                                <select
                                  value={cameraSourceId}
                                  onChange={(event) => setCameraSourceId(event.target.value)}
                                >
                                  {usbAndCaptureSources.length === 0 ? (
                                    <option value="">No local devices found yet</option>
                                  ) : (
                                    usbAndCaptureSources.map((camera) => (
                                      <option key={camera.id} value={camera.id}>
                                        {camera.name} • {camera.type}
                                      </option>
                                    ))
                                  )}
                                </select>
                              </label>
                              <button
                                type="button"
                                className="secondary-action"
                                onClick={() => void syncCameraInventory()}
                                disabled={isCameraScanning}
                              >
                                {isCameraScanning ? 'Scanning…' : 'Scan USB devices'}
                              </button>
                            </div>
                            <small className="camera-status-note">
                              Best for webcams, HDMI capture cards, and laptop-connected production cameras.
                            </small>
                          </>
                        )}

                        {cameraInputMode === 'NETWORK' && canUseNetworkCamera && (
                          <>
                            <div className="camera-network-grid">
                              <label className="control-group">
                                <span>Network camera name</span>
                                <input
                                  type="text"
                                  value={networkCameraName}
                                  onChange={(event) => setNetworkCameraName(event.target.value)}
                                  placeholder="Table 3 overhead"
                                />
                              </label>
                              <label className="control-group">
                                <span>Browser-compatible stream URL</span>
                                <input
                                  type="url"
                                  value={networkCameraUrl}
                                  onChange={(event) => setNetworkCameraUrl(event.target.value)}
                                  placeholder="https://camera.local/live.m3u8"
                                />
                              </label>
                            </div>
                            <small className="camera-status-note">
                              Use a browser-playable network source or bridge URL. Raw RTSP camera feeds typically need a bridge first.
                            </small>
                          </>
                        )}

                        {cameraInputMode !== 'QR' && !isStandalone ? (
                          <label className="control-group">
                            <span>Table coverage</span>
                            <select
                              value={activeCameraTable ?? 1}
                              onChange={(event) => {
                                if (!selectedCameraSource) return;
                                assignCameraToTable(selectedCameraSource.id, Number(event.target.value));
                              }}
                            >
                              {tableOptions.map((tableNumber) => (
                                <option key={`active-map-${tableNumber}`} value={tableNumber}>
                                  Table {tableNumber}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : null}

                        {(cameraInputMode !== 'QR' || cameraConnectionState === 'CONNECTED' || Boolean(cameraPairCode) ||
                          phoneCameraSessions.some((session) => session.cameraId === selectedCameraSource?.id)) && (
                          <div className="camera-connect-row">
                            {cameraInputMode !== 'QR' && (
                              <button
                                type="button"
                                className="secondary-action"
                                onClick={() => void handleConnectSelectedCamera()}
                                disabled={
                                  !selectedCameraSource ||
                                  cameraConnectionState === 'CONNECTED' ||
                                  isCameraConnecting ||
                                  (cameraInputMode === 'NETWORK' && !canUseNetworkCamera)
                                }
                              >
                                {isCameraConnecting ? 'Connecting…' : cameraInputMode === 'NETWORK' ? 'Connect network camera' : 'Connect USB camera'}
                              </button>
                            )}
                            <button
                              type="button"
                              className="secondary-action"
                              onClick={handleDisconnectWirelessCamera}
                              disabled={
                                cameraConnectionState !== 'CONNECTED' &&
                                !cameraPairCode &&
                                !phoneCameraSessions.some((session) => session.cameraId === selectedCameraSource?.id)
                              }
                            >
                              Disconnect
                            </button>
                          </div>
                        )}

                      </div>

                      <div className="camera-preview-shell">
                        <span className="camera-status-note">{cameraStatusNote}</span>
                        {cameraError && <span className="camera-status-error">{cameraError}</span>}
                        {!canUseNetworkCamera && canUseQrCamera && (
                          <span className="camera-status-note">
                            QR phone pairing and USB camera input are included on Pro. Network camera sources unlock with Pro+, Venue, or Platform Admin access.
                          </span>
                        )}
                      </div>

                      <section className="instant-replay-panel" aria-label="Instant replay and highlights">
                        <div className="instant-replay-heading">
                          <div>
                            <strong>Instant Replay</strong>
                            <p>
                              {canUseInstantReplay
                                ? broadcastConfig.streamStatus !== 'LIVE'
                                  ? 'Go live to initialize the rolling replay buffer.'
                                  : replayBufferError
                                    ? <ReplayErrorMessage error={replayBufferError} captureSupported={replayCaptureSupported} />
                                    : `Buffer ${replayAvailableMs >= 30_000 ? 'ready' : 'initializing'} · ${Math.floor(replayAvailableMs / 1000)}s / 30s`
                                : 'Instant replay and highlight capture require Pro+ or Venue access.'}
                            </p>
                          </div>
                          {isReplayAiring && <span className="replay-airing-label">INSTANT REPLAY ON AIR</span>}
                          {!canUseInstantReplay && (
                            <PremiumFeatureOffer title="Instant Replay"
                              description="Capture and replay the moments that matter during your live broadcasts." />
                          )}
                        </div>
                        <div className="camera-route-row replay-capture-row">
                          <button
                            type="button"
                            className="primary-action replay-capture-button"
                            onClick={handleCaptureReplay}
                            disabled={
                              !canUseInstantReplay ||
                              !replayCaptureSupported ||
                              replayAvailableMs <= 0 ||
                              replayCapturePending ||
                              isReplayAiring ||
                              broadcastConfig.streamStatus !== 'LIVE'
                            }
                          >
                            <RotateCcw size={17} aria-hidden="true" />
                            {replayCapturePending ? 'Capturing…' : 'Capture Instant Replay'}
                          </button>
                          {isReplayAiring && (
                            <button type="button" className="secondary-action" onClick={handleReturnToLive}>
                              Return to Live
                            </button>
                          )}
                        </div>

                        {replayClip && (
                          <div className="replay-editor">
                            <div className="replay-video-shell">
                              <video
                                ref={replayVideoRef}
                                src={replayClipUrl || undefined}
                                controls={!isReplayAiring}
                                playsInline
                                onLoadedMetadata={(event) => {
                                  const video = event.currentTarget;
                                  video.currentTime = replayStartMs / 1000;
                                  video.playbackRate = replaySpeed;
                                  setReplayVideoReady(true);
                                }}
                                onTimeUpdate={handleReplayTimeUpdate}
                                onSeeked={handleReplayTimeUpdate}
                                onPlay={() => setReplayPreviewPlaying(true)}
                                onPause={() => setReplayPreviewPlaying(false)}
                                onEnded={() => {
                                  setReplayPreviewPlaying(false);
                                  if (replayAiringRef.current) handleReturnToLive();
                                }}
                                onError={() => {
                                  if (replayAiringRef.current) {
                                    handleReturnToLive();
                                    setReplayBufferError('Replay playback failed. Returning to the live camera feed.');
                                  }
                                }}
                                aria-label="Captured instant replay preview"
                              />
                            </div>
                            <div className="replay-meta-row">
                              <span>Captured {new Date(replayClip.capturedAt).toLocaleTimeString()}</span>
                              <span>{replayClip.initialMetadata?.tournamentName ?? 'Tournament'}</span>
                              {replayClip.initialMetadata?.matchId && <span>Match {replayClip.initialMetadata.matchId.slice(0, 8)}</span>}
                              {(replayPreviewMetadata ?? replayClip.initialMetadata)?.players.map((player) => player.name).filter(Boolean).join(' vs ') && (
                                <span>
                                  {(replayPreviewMetadata ?? replayClip.initialMetadata)?.players.map((player) => `${player.name} ${player.score}`).join(' – ')}
                                </span>
                              )}
                              <span>
                                {(Math.max(0, replayEndMs - replayStartMs) / 1000).toFixed(1)}s clip · {replaySpeed}× ·
                                {' '}{(Math.max(0, replayEndMs - replayStartMs) / 1000 / replaySpeed).toFixed(1)}s on air
                              </span>
                            </div>
                            <div className="replay-presets" aria-label="Replay duration presets">
                              {[5, 10, 15, 30].map((seconds) => (
                                <button
                                  type="button"
                                  key={seconds}
                                  className="secondary-action"
                                  disabled={!replayClip || isReplayAiring}
                                  onClick={() => {
                                    const nextEnd = replayClip.durationMs;
                                    setReplayEndMs(nextEnd);
                                    setReplayStartMs(Math.max(0, nextEnd - seconds * 1000));
                                    if (replayVideoRef.current) replayVideoRef.current.currentTime = Math.max(0, nextEnd - seconds * 1000) / 1000;
                                  }}
                                >
                                  {seconds}s
                                </button>
                              ))}
                            </div>
                            <label className="replay-trim-control">
                              <span>Trim beginning</span>
                              <input
                                type="range"
                                min={0}
                                max={Math.max(0, replayEndMs - 1_000)}
                                step={100}
                                value={replayStartMs}
                                disabled={isReplayAiring}
                                onChange={(event) => {
                                  const start = Number(event.target.value);
                                  setReplayStartMs(start);
                                  setReplayPreviewMetadata(getReplayMetadataAt(replayClip, start));
                                }}
                              />
                            </label>
                            <label className="replay-trim-control">
                              <span>Trim end</span>
                              <input
                                type="range"
                                min={Math.min(replayClip.durationMs, replayStartMs + 1_000)}
                                max={replayClip.durationMs}
                                step={100}
                                value={replayEndMs}
                                disabled={isReplayAiring}
                                onChange={(event) => setReplayEndMs(Number(event.target.value))}
                              />
                            </label>
                            <div className="replay-editor-actions">
                              <button
                                type="button"
                                className="secondary-action"
                                onClick={() => {
                                  const video = replayVideoRef.current;
                                  if (!video) return;
                                  if (video.paused) void video.play().catch((error) => setReplayBufferError(error.message));
                                  else video.pause();
                                }}
                                disabled={!replayVideoReady || isReplayAiring}
                              >
                                {replayPreviewPlaying ? <Pause size={15} /> : <Play size={15} />}
                                {replayPreviewPlaying ? 'Pause' : 'Play'}
                              </button>
                              <button
                                type="button"
                                className="secondary-action"
                                onClick={() => {
                                  const video = replayVideoRef.current;
                                  if (!video) return;
                                  video.currentTime = replayStartMs / 1000;
                                  void video.play().catch((error) => setReplayBufferError(error.message));
                                }}
                                disabled={!replayVideoReady || isReplayAiring}
                              >
                                <RotateCcw size={15} /> Restart
                              </button>
                              <button
                                type="button"
                                className="secondary-action"
                                onClick={() => setReplaySpeed((speed) => speed === 1 ? 0.5 : 1)}
                                disabled={isReplayAiring}
                              >
                                {replaySpeed === 1 ? '0.5× Slow motion' : 'Normal speed'}
                              </button>
                              <button
                                type="button"
                                className="primary-action"
                                onClick={() => void handleAirReplay()}
                                disabled={
                                  !replayVideoReady ||
                                  isReplayAiring ||
                                  replayCapturePending ||
                                  !canUseInstantReplay ||
                                  broadcastConfig.streamStatus !== 'LIVE' ||
                                  !selectedBroadcastChannel
                                }
                              >
                                <Radio size={15} /> Air Replay
                              </button>
                              <button
                                type="button"
                                className="secondary-action"
                                onClick={() => void handleSaveReplayClip()}
                                disabled={!canUseInstantReplay || !currentUser?.id || !currentUser?.email || Boolean(replayClipSavedId) || replaySavePending}
                              >
                                {replaySavePending ? 'Trimming & Saving…' : replayClipSavedId ? 'Clip Saved' : 'Save Trimmed Clip'}
                              </button>
                              <button
                                type="button"
                                className="secondary-action"
                                onClick={() => {
                                  if (replayClip && !replayClipSavedId && !window.confirm('Discard this unsaved replay capture?')) return;
                                  if (isReplayAiring) handleReturnToLive();
                                  setReplayClip(null);
                                  setReplayClipSavedId(null);
                                  setReplayClipUrl('');
                                }}
                              >
                                Discard
                              </button>
                            </div>
                            <p className="replay-small-note">
                              Airing switches the existing viewer feed. Saving locally trims the selected range and burns its historical scoreboard into the exported video.
                            </p>
                          </div>
                        )}
                        {replayStorageError && <p className="camera-status-error">{replayStorageError}</p>}
                        {currentUser?.id && currentUser.email && (
                          <div className="local-highlights">
                            <strong>Local Highlights <span>({savedHighlights.length})</span></strong>
                            {savedHighlights.length === 0 ? (
                              <p className="replay-small-note">Saved clips remain on this device. Browser storage may be cleared by device or browser settings.</p>
                            ) : (
                              <div className="local-highlight-list">
                                {savedHighlights.map((highlight) => (
                                  <div className="local-highlight-row" key={highlight.id}>
                                    <div>
                                      <strong>{highlight.title}</strong>
                                      <span>
                                        {highlight.tournamentName} · {(highlight.durationMs / 1000).toFixed(1)}s · {(highlight.blob.size / (1024 * 1024)).toFixed(1)} MB
                                      </span>
                                    </div>
                                    <div className="replay-editor-actions">
                                      <button type="button" className="secondary-action" disabled={isReplayAiring} onClick={() => handleOpenSavedHighlight(highlight)}>Preview</button>
                                      <button type="button" className="secondary-action" onClick={() => void handleRenameSavedHighlight(highlight)}>Rename</button>
                                      <button type="button" className="secondary-action" onClick={() => handleExportSavedHighlight(highlight)}>Export</button>
                                      <button type="button" className="secondary-action" onClick={() => void handleDeleteSavedHighlight(highlight)}>Delete</button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                        {currentUser?.id && currentUser.email && (
                          <LocalHighlightReel
                            enabled={currentTournament.status === 'COMPLETED' && canUseInstantReplay}
                            tournamentId={currentTournament.id}
                            tournamentName={currentTournament.name}
                            venue={currentTournament.venueName ?? currentTournament.location ?? ''}
                            date={currentTournament.date ?? ''}
                            highlights={savedHighlights}
                          />
                        )}
                      </section>
                    </article>
                  </div>

                  <details className="broadcast-advanced broadcast-settings">
                    <summary>Advanced broadcast settings</summary>
                  {currentTournament.id === id && (
                    <TdLogoManager key={currentTournament.id} ownerId={currentUser.id} tournamentId={currentTournament.id} onChange={handleTdLogosChange} />
                  )}
                  <article className="broadcast-panel">
                    <div className="broadcast-public-listing">
                      <div className="broadcast-public-listing-head">
                        <strong>Public TDTV listing</strong>
                        <span>
                          {currentTdtvPublication
                            ? `${['LIVE', 'INTERRUPTED'].includes(currentTdtvPublication.status) ? 'Channel' : currentTdtvPublication.status} · ${currentTdtvPublication.channelNumber}`
                            : hasPublicSchedule ? 'Scheduled' : 'Not published'}
                        </span>
                      </div>
                      <p className="broadcast-copy">
                        Schedule this event on the TDTV Guide without reserving a channel. Broadcasting still requires an eligible channel.
                      </p>
                      <label className="control-group">
                        <span>Scheduled start</span>
                        <input
                          type="datetime-local"
                          value={broadcastScheduleInput}
                          onChange={(event) => setBroadcastScheduleInput(event.target.value)}
                          disabled={!canUseTdChannelHub || isTournamentReadOnly || isBroadcastSaving || isStandalone}
                        />
                        {isStandalone && <small>Edit the match to change its scheduled start.</small>}
                      </label>
                      {!canUseTdChannelHub && (
                        <div>
                          <p className="broadcast-copy">Publishing to the public TDTV directory requires Pro+ or Venue.</p>
                          <PremiumFeatureOffer title="TDTV Publishing" feature="broadcast"
                            description="Share your live tournament with viewers on the public TDTV guide." />
                        </div>
                      )}
                      <div className="camera-route-row">
                        <button
                          type="button"
                          className="secondary-action"
                          onClick={() => void handleScheduleBroadcast()}
                          disabled={!canUseTdChannelHub || isTournamentReadOnly || isBroadcastSaving}
                        >
                          {isBroadcastSaving ? 'Saving…' : hasPublicSchedule ? 'Update schedule' : 'Schedule on TDTV'}
                        </button>
                        {hasPublicSchedule && <button type="button" className="secondary-action danger-action"
                          disabled={isBroadcastSaving} onClick={() => void handleCancelSchedule()}>Cancel schedule</button>}
                      </div>
                    </div>
                  </article>
                  <article className="broadcast-panel">
                    <h3>TDTV Channel Hub</h3>
                    {!canUseTdChannelHub ? (
                      <p className="broadcast-copy">
                        Live channel selection is available for Pro+, Venue, and Platform Admin tiers.
                      </p>
                    ) : (
                      <>
                        <div className="channel-convention-card">
                          <strong>CHANNEL NAMING MAP</strong>
                          <ul>
                            {channelNamingConventionHelp.map((hint) => (
                              <li key={hint}>{hint}</li>
                            ))}
                          </ul>
                        </div>
                        {isSupabaseConfigured ? (
                          <div className="broadcast-copy">
                            {selectedBroadcastChannel ? (
                              <p>This tournament uses channel {channelResolution?.channel?.channelNumber}, assigned by TDTV.</p>
                            ) : !(channelResolution?.key === channelResolutionKey && channelResolution.error) &&
                              <p>Resolving your TDTV channel…</p>}
                            {channelResolution?.key === channelResolutionKey && channelResolution.error && (
                              <>
                                <p role="alert">{channelResolution.error}</p>
                                <button type="button" className="secondary-action"
                                  onClick={() => setChannelRetry((version) => version + 1)}>Retry channel lookup</button>
                              </>
                            )}
                            {channelList?.key === channelContextKey && channelList.loading &&
                              <p>Loading your assigned channels…</p>}
                            {channelList?.key === channelContextKey && channelList.error && (
                              <>
                                <p role="alert">{channelList.error}</p>
                                <button type="button" className="secondary-action"
                                  onClick={() => setChannelRetry((version) => version + 1)}>Retry channel list</button>
                              </>
                            )}
                            {channelList?.key === channelContextKey && !channelList.loading &&
                              channelList.channels.length > 0 &&
                              (channelList.channels.length > 1 || Boolean(channelResolution?.error)) && (
                              <label className="control-group">
                                <span>Choose an assigned channel</span>
                                <select
                                  value={channelList.channels.some((channel) => channel.channelId === selectedBroadcastChannel?.id)
                                    ? selectedBroadcastChannel?.id : ''}
                                  onChange={(event) => {
                                    if (event.target.value) {
                                      setChannelChoice({ key: channelContextKey, id: event.target.value });
                                      if (event.target.value === existingChannelId) {
                                        setChannelRetry((version) => version + 1);
                                      }
                                    }
                                  }}
                                >
                                  <option value="" disabled>Select a channel</option>
                                  {channelList.channels.map((channel) => (
                                    <option key={channel.channelId} value={channel.channelId}>
                                      Channel {channel.channelNumber} ({channel.channelType}) — {channel.channelId}
                                    </option>
                                  ))}
                                </select>
                                <small>Existing tournament assignments take precedence over a new selection.</small>
                              </label>
                            )}
                            {channelList?.key === channelContextKey && !channelList.loading && !channelList.error &&
                              channelList.channels.length === 0 && channelResolution?.error &&
                              <p>No assigned channels are available for this account.</p>}
                          </div>
                        ) : adminAssignedChannel && selectedBroadcastChannel ? (
                          <p className="broadcast-copy">
                            This tournament is assigned to channel {adminAssignedChannel.channelNumber} by the platform administrator.
                          </p>
                        ) : allowedBroadcastChannels.length === 0 ? (
                          <p className="broadcast-copy">
                            No eligible channels are assigned to this account yet.
                          </p>
                        ) : (
                          <>
                            <label className="control-group">
                              <span>Choose broadcast channel</span>
                              <select
                                value={broadcastConfig.channelId ?? ''}
                                onChange={(event) => handleSelectChannel(event.target.value)}
                              >
                                {allowedBroadcastChannels.map((channel) => (
                                  <option key={channel.id} value={channel.id}>
                                    {formatChannelOptionLabel(channel)}
                                  </option>
                                ))}
                              </select>
                              <small>Available selections follow the venue and TD channel ranges above. TDTV-000 is a lobby loop, not a user broadcast channel.</small>
                            </label>
                            <div className="channel-selection-brief">
                              <span>This tournament will occupy:</span>
                              <strong>
                                {formatChannelOptionLabel(
                                  allowedBroadcastChannels.find((channel) => channel.id === broadcastConfig.channelId) ??
                                    allowedBroadcastChannels[0]
                                )}
                              </strong>
                            </div>
                          </>
                        )}
                      </>
                    )}
                  </article>
                  </details>
                </>
              )}
            </div>
          )}

          {isGoLiveConfirmOpen && (
            <div className="broadcast-modal-backdrop" role="dialog" aria-modal="true" aria-label="Confirm go live">
              <div className="broadcast-modal">
                <h3>Confirm broadcast launch</h3>
                <p>Before going live, agree to TDTV broadcast terms.</p>
                <p>Going live replaces your existing broadcast on this channel, if any.</p>
                <label className="broadcast-check-row">
                  <input
                    type="checkbox"
                    checked={tosConfirmChecked}
                    onChange={(event) => setTosConfirmChecked(event.target.checked)}
                  />
                  <span>
                    I agree this stream follows ToS, including PG kid-appropriate content only and no prohibited content.
                    {' '}
                    <a href={getAppRouteUrl('/terms-of-service')} target="_blank" rel="noreferrer">View ToS</a>
                  </span>
                </label>
                <div className="camera-route-row">
                  <button type="button" className="primary-action" onClick={handleConfirmGoLive} disabled={isBroadcastSaving}>
                    Confirm and go live
                  </button>
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => setIsGoLiveConfirmOpen(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}

          {workflowTab === 'BRACKET' && (
            <div className="bracket-tab">
              <section className="bracket-controls bracket-controls--spotlight">
                <div className="bracket-controls-head">
                  <div>
                    <h3>Match Control</h3>
                    <span>Swipe the full queue or tap any match to inspect how many are ahead.</span>
                  </div>
                  <span>{focusMatch ? `${carouselMatches.length} match${carouselMatches.length === 1 ? '' : 'es'} remaining` : 'Waiting'}</span>
                </div>

                {carouselMatches.length > 0 && (
                  <div className="match-carousel-shell">
                    <button
                      type="button"
                      className="carousel-nav-btn"
                      onClick={() => {
                        const currentIndex = carouselMatches.findIndex((match) => match.id === focusMatch?.id);
                        const nextIndex = currentIndex <= 0 ? carouselMatches.length - 1 : currentIndex - 1;
                        const nextMatchId = carouselMatches[nextIndex]?.id ?? null;
                        if (nextMatchId) setFocusedMatch(nextMatchId);
                      }}
                      aria-label="Show previous active match"
                    >
                      <ChevronLeft size={20} strokeWidth={2.6} />
                    </button>
                    <div
                      ref={matchCarouselTrackRef}
                      className="match-carousel-track"
                      role="list"
                      aria-label="Remaining match carousel"
                      onScroll={handleCarouselScroll}
                      onTouchStart={matchCarouselScrollTracker.markUserInteraction}
                      onWheel={(event) => {
                        if (event.deltaX !== 0 || (event.shiftKey && event.deltaY !== 0)) {
                          matchCarouselScrollTracker.markUserInteraction();
                        }
                      }}
                      onPointerMove={(event) => {
                        if (event.buttons !== 0) matchCarouselScrollTracker.markUserInteraction();
                      }}
                      onKeyDown={(event) => {
                        if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
                          matchCarouselScrollTracker.markUserInteraction();
                        }
                      }}
                    >
                      {carouselMatches.map((match, index) => (
                        <button
                          key={`live-card-${match.id}`}
                          type="button"
                          className={`match-carousel-card ${focusMatch?.id === match.id ? 'active' : ''}`}
                          onClick={() => setFocusedMatch(match.id)}
                          ref={(node) => {
                            matchCarouselCardRefs.current[match.id] = node;
                          }}
                        >
                          <div className="match-carousel-card-head">
                            <strong>{getDisplayTableForMatch(match.id) ? `Table ${getDisplayTableForMatch(match.id)}` : `Match ${index + 1}`}</strong>
                            <div className="match-carousel-head-pills">
                              {isBroadcastLiveTable(match.id) ? <span className="tdtv-live-pill">TDTV</span> : null}
                              <span className={`match-carousel-state match-carousel-state--${getCarouselMatchStatusTone(getCarouselMatchStatusLabel(match.id, match.state))}`}>
                                {getCarouselMatchStatusLabel(match.id, match.state)}
                              </span>
                            </div>
                          </div>
                          <small>Round {match.round} • Match {match.slot + 1}{getRaceLabel(match) && ` • ${getRaceLabel(match)}`}</small>
                          {getDisplayEntrants(match).map((entrant, entrantIndex) => (
                            <span
                              key={`live-${entrant.key}`}
                              className={`match-carousel-player ${
                                actionableMatchIds.has(match.id)
                                  ? `match-carousel-player--${entrantIndex === 0 ? 'red' : 'blue'}`
                                  : `match-carousel-player--queued-${entrantIndex === 0 ? 'dark' : 'light'}`
                              }`}
                            >
                              <span>{entrant.label}</span>
                              {entrant.isBye && <span className="bye-pill">BYE</span>}
                            </span>
                          ))}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="carousel-nav-btn"
                      onClick={() => {
                        const currentIndex = carouselMatches.findIndex((match) => match.id === focusMatch?.id);
                        const nextIndex = currentIndex >= carouselMatches.length - 1 ? 0 : currentIndex + 1;
                        const nextMatchId = carouselMatches[nextIndex]?.id ?? null;
                        if (nextMatchId) setFocusedMatch(nextMatchId);
                      }}
                      aria-label="Show next active match"
                    >
                      <ChevronRight size={20} strokeWidth={2.6} />
                    </button>
                  </div>
                )}

                {carouselMatches.length > 1 && (
                  <div className="match-carousel-dots" role="tablist" aria-label="Match carousel pagination">
                    {carouselMatches.map((match, index) => (
                      <button
                        key={`match-dot-${match.id}`}
                        type="button"
                        className={`match-carousel-dot ${focusMatch?.id === match.id ? 'active' : ''}`}
                        aria-label={`Focus ${getDisplayTableForMatch(match.id) ? `table ${getDisplayTableForMatch(match.id)}` : `match ${index + 1}`}`}
                        aria-pressed={focusMatch?.id === match.id}
                        onClick={() => setFocusedMatch(match.id)}
                      />
                    ))}
                  </div>
                )}

                {focusMatch ? (
                  <>
                    <div className="match-control-hero">
                      <div className="match-control-hero-copy">
                        <div className="match-control-kicker-row">
                          <strong>{getDisplayTableForMatch(focusMatch.id) ? `Table ${getDisplayTableForMatch(focusMatch.id)}` : `Match ${focusMatch.slot + 1}`}</strong>
                          <span className={`bracket-live-pill ${focusMatchIsActionable ? 'active' : ''}`}>
                            <Play size={13} strokeWidth={2.4} />
                            {getCarouselMatchStatusLabel(focusMatch.id, focusMatch.state)}
                          </span>
                          {isBroadcastLiveTable(focusMatch.id) ? <span className="tdtv-live-pill">TDTV</span> : null}
                        </div>
                        <span className="match-control-round-copy">Round {focusMatch.round} • Match {focusMatch.slot + 1}</span>
                      </div>
                      <div className="match-race-pill">
                        <Info size={15} strokeWidth={2.2} />
                        <span>{getRaceLabel(focusMatch) || 'Chip play'}</span>
                      </div>
                    </div>
                    <div className="match-score-stage">
                      {focusEntrants[0] ? (
                        <div className={`match-player-card ${
                          focusMatchIsActionable
                            ? 'match-player-card--red'
                            : focusEntrants[0].isBye
                              ? 'match-player-card--bye'
                              : 'match-player-card--queued'
                        }`}>
                          <span className="match-player-label">Player A</span>
                          <strong>{focusEntrants[0].label}</strong>
                          <span className="match-player-stat">
                            {focusEntrants[0].playerId ? (players.find((entry) => entry.id === focusEntrants[0].playerId)?.wins ?? 0) : 0} tournament wins
                          </span>
                          {focusEntrants[0].isBye && <span className="bye-pill bye-pill--inline">BYE</span>}
                        </div>
                      ) : null}
                      <div className="match-score-versus" aria-hidden="true">VS</div>
                      {focusEntrants[1] ? (
                        <div className={`match-player-card ${
                          focusEntrants[1].isBye
                            ? 'match-player-card--bye'
                            : focusMatchIsActionable
                              ? 'match-player-card--blue'
                              : 'match-player-card--queued'
                        }`}>
                          <span className="match-player-label">Player B</span>
                          <strong>{focusEntrants[1].label}</strong>
                          <span className="match-player-stat">
                            {focusEntrants[1].playerId ? (players.find((entry) => entry.id === focusEntrants[1].playerId)?.wins ?? 0) : 0} tournament wins
                          </span>
                          {focusEntrants[1].isBye && <span className="bye-pill bye-pill--inline">BYE</span>}
                        </div>
                      ) : null}
                    </div>
                    <div className="match-race-note">
                      <Info size={16} strokeWidth={2.2} />
                      <span>
                        {currentTournament.format === 'MODIFIED_ELIMINATION'
                          ? focusedRacePlan.shifted && focusedRacePlan.shiftStartRound
                            ? `Late-bracket race plan active from round ${focusedRacePlan.shiftStartRound}: winners ${focusedRacePlan.winnersRaceTo}, losers ${focusedRacePlan.losersRaceTo}.`
                            : currentTournament.raceShiftStartRound
                              ? `Early-bracket race plan active. Winners ${focusedRacePlan.winnersRaceTo}, losers ${focusedRacePlan.losersRaceTo}; shifts on round ${currentTournament.raceShiftStartRound} to ${currentTournament.winnersRaceToAfterShift}/${currentTournament.losersRaceToAfterShift}.`
                              : `Modified elimination is active. Winners-side matches race to ${focusedRacePlan.winnersRaceTo}; losers-side matches race to ${focusedRacePlan.losersRaceTo}.`
                          : 'Tap the winner below to advance the bracket. This control is optimized for fast table-side operation.'}
                      </span>
                    </div>
                    {focusMatchIsActionable ? (
                      <div className="winner-pick-grid">
                        {(focusMatch.state === 'BYE' && focusByeEntrant ? [focusByeEntrant] : focusEntrants.filter((entrant) => !entrant.isBye && entrant.playerId)).map((entrant, index) => (
                          <button
                            key={`${focusMatch.id}-focus-${entrant.key}`}
                            type="button"
                            className={`winner-pick-btn winner-pick-btn--${index === 0 ? 'red' : 'blue'}`}
                            onClick={() => handleCompleteMatch(focusMatch.id, entrant.playerId as string)}
                            disabled={currentTournament.status !== 'ACTIVE'}
                          >
                            <Trophy size={18} strokeWidth={2.2} />
                            <span className="winner-pick-copy">
                              <span className="winner-pick-name">{focusMatch.state === 'BYE' ? `Advance ${entrant.label}` : `Mark ${entrant.label} as Winner`}</span>
                              <span className="winner-pick-sub">{focusMatch.state === 'BYE' ? 'Tap to advance the bracket' : 'Tap once to post result'}</span>
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="match-race-note">
                        <Info size={16} strokeWidth={2.2} />
                        <span>
                          {focusMatch.state === 'BYE'
                            ? 'This match is an automatic advance. The player with no opponent receives a bye.'
                            : 'This match is waiting on a table. You can review it now, but winner controls unlock only when the match becomes active.'}
                        </span>
                      </div>
                    )}
                    <div className="match-control-footer">
                      <span>{focusMatchIndex >= 0 ? `${focusMatchIndex} match${focusMatchIndex === 1 ? '' : 'es'} ahead of this one in the queue.` : 'Queue ready.'}</span>
                      <button type="button" className="small-action-btn" onClick={() => setIsBracketExpanded(true)}>
                        Expand full bracket
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="bracket-empty-copy">No actionable matches right now. Winners appear here as rounds progress.</p>
                )}
              </section>

              {!isStandalone && !isTournamentReadOnly &&
                (currentTournament.format === 'SINGLE_ELIMINATION' || currentTournament.format === 'DOUBLE_ELIMINATION') && (
                <RaceSettingsEditor
                  key={`${currentTournament.id}-${currentTournament.winnersRaceTo}-${currentTournament.losersRaceTo}`}
                  tournament={currentTournament}
                  onApply={(winners, losers) => updateRaceSettings(currentTournament.id, winners, losers)}
                />
              )}

              <details className={`bracket-setup-card bracket-accordion ${!canCreateBracket ? 'bracket-setup-card--locked' : ''}`}>
                <summary className="bracket-accordion-summary">
                  <span className="bracket-setup-head-line">
                    <span className="bracket-accordion-title">Bracket Setup</span>
                    <span className={`bracket-lock-pill ${!canCreateBracket ? 'locked' : 'editable'}`}>
                      {canCreateBracket ? 'Editable' : 'Locked'}
                    </span>
                  </span>
                  <ChevronDown size={20} aria-hidden="true" />
                </summary>
                <div className="bracket-accordion-content">
                  <div className="bracket-setup-head">
                    <div>
                      <p>
                        {canCreateBracket
                          ? 'Choose how the field should be seeded before the bracket is generated. Manual seeding opens a saved seed board so you can drag players into place.'
                          : 'Bracket is locked after generation. Seeding and bracket structure are now fixed to keep tournament flow consistent.'}
                      </p>
                    </div>
                    <div className="bracket-setup-actions">
                      {seedingMode === 'MANUAL' && canCreateBracket && (
                        <button type="button" className="secondary-action bracket-setup-btn" onClick={openManualSeedModal}>
                          Edit Manual Seeds
                        </button>
                      )}
                      {canCreateBracket && (
                        <button type="button" className="primary-action bracket-setup-btn" onClick={handleCreateBracket} disabled={players.length < 2}>
                          Create Bracket
                        </button>
                      )}
                    </div>
                  </div>

                  {currentTournament.format === 'DOUBLE_ELIMINATION' && (
                    <div className="bracket-bye-summary" role="status">
                      <strong>{players.length} Registered Players</strong>
                      <span>{doubleEliminationBracketSize || '—'}-Player Bracket</span>
                      <span>{automaticByeCount} Automatic Byes</span>
                    </div>
                  )}

                  <div className="bracket-setup-stack">
                    <label className="control-group bracket-seeding-control">
                      <span>Seed type</span>
                      <select
                        value={seedingMode}
                        onChange={(event) => handleSeedingModeChange(event.target.value as TournamentSeedMode)}
                        disabled={!canCreateBracket}
                      >
                        {SEEDING_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      <small>
                        {seedingMode === 'MANUAL'
                          ? 'Manual seeding uses the saved order from your seed board.'
                          : 'This seed type will be applied when the bracket is generated.'}
                      </small>
                    </label>
                    <div className="bracket-seeding-preview">
                      <div className="bracket-seeding-preview-head">
                        <strong>Seed preview</strong>
                        <span>{seedingPreviewIds.length} players</span>
                      </div>
                      {seedingPreviewIds.length === 0 ? (
                        <p className="bracket-empty-copy">Add at least two players to build a seeded bracket.</p>
                      ) : (
                        <div className="bracket-seeding-list">
                          {seedingPreviewIds.map((playerId, index) => {
                            const player = players.find((entry) => entry.id === playerId);
                            if (!player) return null;
                            return (
                              <div key={`seed-preview-${player.id}`} className="bracket-seeding-row">
                                <span className="seed-index">#{index + 1}</span>
                                <strong>{player.displayName}</strong>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </details>

              <div className="bracket-command-grid">
                <details className="bracket-stage-card bracket-accordion">
                  <summary className="bracket-accordion-summary">
                    <span className="bracket-accordion-title">Tournament Bracket</span>
                    <ChevronDown size={20} aria-hidden="true" />
                  </summary>
                  <div className="bracket-accordion-content">
                    <div className="bracket-stage-head">
                      <div>
                        <p>
                          {currentTournament.bracketGenerated
                            ? currentTournament.status === 'ACTIVE'
                              ? 'Tournament is active. Swipe through the queue and score only the matches that are on table.'
                              : 'Bracket is built. Review the draw, then start the tournament when players are ready.'
                            : 'Select a seed type above, then generate the bracket from that saved order.'}
                        </p>
                      </div>
                      <div className="bracket-stage-actions">
                        <span className="bracket-stage-pill bracket-stage-pill--active">
                          <Trophy size={14} strokeWidth={2.2} />
                          Main Bracket
                        </span>
                        <button type="button" className="bracket-stage-pill" onClick={() => setIsBracketExpanded(true)}>
                          <Expand size={14} strokeWidth={2.2} />
                          Full Screen
                        </button>
                      </div>
                    </div>

                    <div className="bracket-hero-wrap">
                      <button type="button" className="bracket-hero" onClick={() => setIsBracketExpanded(true)}>
                        <div className="bracket-board bracket-board--mini">
                          {bracketRounds.length === 0 ? (
                            <div className="bracket-empty">Generate and start tournament to view bracket flow.</div>
                          ) : (
                            bracketRounds.map((round) => (
                              <div key={`round-mini-${round.stage}-${round.round}`} className="bracket-round">
                                <h4>{bracketGroupTitle(round.stage, round.round)}</h4>
                                {round.matches.map((match) => (
                                  <div key={match.id} className="bracket-match-card">
                                    {match.state !== 'BYE' && <small className="bracket-match-race">{getRaceLabel(match)}</small>}
                                    {match.state === 'BYE' && match.entrants.length === 0 && (
                                      <span className="bracket-empty-position">BYE · Empty position</span>
                                    )}
                                    {(match.entrants || []).slice(0, 2).map((entrantId, entrantIndex) => {
                                      const isWinner = match.winnerId === entrantId;
                                      const showByePill = entrantHasBye(match.id, entrantId);
                                      return (
                                        <span
                                          key={`${match.id}-${entrantId}`}
                                          className={`bracket-entrant bracket-entrant--${entrantIndex === 0 ? 'red' : 'blue'} ${isWinner ? 'winner' : ''}`}
                                        >
                                          <span>{getPlayerName(entrantId)}</span>
                                          {showByePill && <span className="bye-pill">BYE</span>}
                                        </span>
                                      );
                                    })}
                                  </div>
                                ))}
                              </div>
                            ))
                          )}
                        </div>
                      </button>
                    </div>
                  </div>
                </details>
              </div>
            </div>
         )}
      </section>

      {isBracketExpanded && (
        <div className="bracket-overlay" role="dialog" aria-modal="true" aria-label="Expanded bracket">
          <div className="bracket-overlay-shell">
            <button type="button" className="bracket-overlay-close" onClick={() => setIsBracketExpanded(false)}>
              Close
            </button>
            <div className="bracket-board bracket-board--expanded">
              {bracketRounds.length === 0 ? (
                <div className="bracket-empty">No bracket available yet.</div>
              ) : (
                bracketRounds.map((round) => (
                  <div key={`round-expanded-${round.stage}-${round.round}`} className="bracket-round">
                    <h4>{bracketGroupTitle(round.stage, round.round)}</h4>
                    {round.matches.map((match) => (
                      <div key={`expanded-${match.id}`} className="bracket-match-card">
                        {match.state !== 'BYE' && <small className="bracket-match-race">{getRaceLabel(match)}</small>}
                        {match.state === 'BYE' && match.entrants.length === 0 && (
                          <span className="bracket-empty-position">BYE · Empty position</span>
                        )}
                        {(match.entrants || []).slice(0, 2).map((entrantId, entrantIndex) => {
                          const isWinner = match.winnerId === entrantId;
                          const showByePill = entrantHasBye(match.id, entrantId);
                          return (
                            <span
                              key={`${match.id}-expanded-${entrantId}`}
                              className={`bracket-entrant bracket-entrant--${entrantIndex === 0 ? 'red' : 'blue'} ${isWinner ? 'winner' : ''}`}
                            >
                              <span>{getPlayerName(entrantId)}</span>
                              {showByePill && <span className="bye-pill">BYE</span>}
                            </span>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {isManualSeedModalOpen && (
        <div className="broadcast-modal-backdrop" role="dialog" aria-modal="true" aria-label="Manual seeding">
          <div className="broadcast-modal seeding-modal">
            <div className="seeding-modal-head">
              <div>
                <h3>Manual Seed Board</h3>
                <p>Drag players into position or use the arrow buttons, then save this seed order for bracket generation.</p>
              </div>
              <span className="bracket-stage-pill">Manual seeding</span>
            </div>

            <div className="seeding-modal-list">
              {manualSeedDraftOrder.map((playerId, index) => {
                const player = players.find((entry) => entry.id === playerId);
                if (!player) return null;
                return (
                  <div
                    key={`manual-seed-${player.id}`}
                    className={`seeding-modal-row ${draggingManualSeedId === player.id ? 'dragging' : ''}`}
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', player.id);
                      setDraggingManualSeedId(player.id);
                    }}
                    onDragOver={(event) => {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'move';
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const draggedPlayerId = event.dataTransfer.getData('text/plain') || draggingManualSeedId;
                      if (draggedPlayerId) insertManualSeedBefore(draggedPlayerId, player.id);
                      setDraggingManualSeedId(null);
                    }}
                    onDragEnd={() => setDraggingManualSeedId(null)}
                  >
                    <div className="seeding-modal-row-main">
                      <span className="seed-index">#{index + 1}</span>
                      <span className="seeding-drag-handle" aria-hidden="true">≡</span>
                      <strong>{player.displayName}</strong>
                    </div>
                    <div className="seeding-modal-row-actions">
                      <button type="button" className="small-action-btn" onClick={() => moveManualSeedDraftPlayer(player.id, -1)}>
                        ↑
                      </button>
                      <button type="button" className="small-action-btn" onClick={() => moveManualSeedDraftPlayer(player.id, 1)}>
                        ↓
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="camera-route-row">
              <button type="button" className="primary-action" onClick={handleSaveManualSeedOrder}>
                Save Seed Order
              </button>
              <button
                type="button"
                className="secondary-action"
                onClick={() => {
                  setManualSeedDraftOrder(normalizeManualSeedIds(manualOrder));
                  setDraggingManualSeedId(null);
                  setIsManualSeedModalOpen(false);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
