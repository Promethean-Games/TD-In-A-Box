import { v4 as uuidv4 } from 'uuid';
import { supabase } from '@/lib/supabase';
import { getRemotePhoneCameraSessions, type RemotePhoneCameraSession } from '@/lib/remoteCameraPairing';

interface CameraSnapshot {
  connectedIds: string[];
  selectedId: string;
  activeStream: MediaStream | null;
  networkPlaying: boolean;
}

export function countConnectedCameras(snapshot: CameraSnapshot, phoneSessions: RemotePhoneCameraSession[]): number {
  const connected = new Set(snapshot.connectedIds);
  const liveIds = new Set<string>();
  const hasLiveVideo = (stream: MediaStream | null) =>
    Boolean(stream?.getVideoTracks().some((track) => track.readyState === 'live'));

  for (const session of phoneSessions) {
    if (session.status === 'connected' && hasLiveVideo(session.stream)) {
      liveIds.add(session.cameraId);
    }
  }
  if (connected.has(snapshot.selectedId) && !phoneSessions.some((session) => session.cameraId === snapshot.selectedId) &&
    (hasLiveVideo(snapshot.activeStream) || snapshot.networkPlaying)) {
    liveIds.add(snapshot.selectedId);
  }
  return liveIds.size;
}

let tournamentId = '';
let ownerId = '';
let sessionId = '';
let snapshot: CameraSnapshot = { connectedIds: [], selectedId: '', activeStream: null, networkPlaying: false };
let timer: number | null = null;
let queue: Promise<void> = Promise.resolve();
let hasReportedPresence = false;

function enqueueReport(id: string, session: string, count: number): void {
  queue = queue.then(async () => {
    if (!supabase) throw new Error('Supabase is required to report connected cameras.');
    const { error } = await supabase.rpc('report_tournament_camera_presence', {
      p_tournament_id: id,
      p_session_id: session,
      p_camera_count: count
    });
    if (error) throw new Error(error.message);
    if (tournamentId === id && sessionId === session && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tdiab:camera-presence-error', { detail: '' }));
    }
  }).catch((error: unknown) => {
    console.warn('Unable to report tournament camera connections:', error);
    if (tournamentId === id && sessionId === session && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tdiab:camera-presence-error', {
        detail: `Camera counts may be unavailable to administrators: ${error instanceof Error ? error.message : 'reporting failed.'}`
      }));
    }
  });
}

function reportPresence(): void {
  if (!tournamentId) return;
  const count = countConnectedCameras(snapshot, getRemotePhoneCameraSessions());
  if (count > 0) {
    hasReportedPresence = true;
    enqueueReport(tournamentId, sessionId, count);
  } else if (hasReportedPresence) {
    hasReportedPresence = false;
    enqueueReport(tournamentId, sessionId, 0);
  }
}

export function updateTournamentCameraPresence(id: string, userId: string, next: CameraSnapshot): void {
  if (!id) return;
  if (id !== tournamentId || userId !== ownerId) {
    stopTournamentCameraPresence();
    tournamentId = id;
    ownerId = userId;
    sessionId = uuidv4();
  }
  snapshot = next;
  reportPresence();
  if (timer === null && typeof window !== 'undefined') {
    timer = window.setInterval(reportPresence, 20_000);
  }
}

export function stopTournamentCameraPresence(): void {
  if (timer !== null) window.clearInterval(timer);
  timer = null;
  if (tournamentId && hasReportedPresence) enqueueReport(tournamentId, sessionId, 0);
  tournamentId = '';
  ownerId = '';
  sessionId = '';
  hasReportedPresence = false;
}

export function stopTournamentCameraPresenceForOtherUser(userId: string): void {
  if (ownerId && ownerId !== userId) stopTournamentCameraPresence();
}

export function clearTournamentNetworkCameraPresence(id: string): void {
  if (tournamentId !== id || !snapshot.networkPlaying) return;
  snapshot = { ...snapshot, networkPlaying: false };
  reportPresence();
}
