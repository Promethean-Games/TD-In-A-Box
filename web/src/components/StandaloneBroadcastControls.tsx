import { useCallback, useEffect, useRef, useState } from 'react';
import { canAccessEntitlement, getCurrentUser } from '@/lib/auth';
import { formatChannelOptionLabel, getAllowedBroadcastChannelsForUser } from '@/lib/channel';
import { clearPublishedBroadcastLiveStream, publishBroadcastLiveStream } from '@/lib/broadcast';
import { broadcastHostSession } from '@/lib/broadcastHostSession';
import {
  getOwnedTdtvBroadcastByTournamentId, refreshOwnedTdtvBroadcasts,
  setTdtvBroadcastHeartbeatChannel, setTdtvBroadcastStandby, startTdtvBroadcast,
  type TdtvBroadcastDirectoryEntry
} from '@/lib/broadcastDirectory';
import { createHostChannelRelay } from '@/lib/liveRelay';
import { goLiveStandaloneBroadcast, type StoredStandaloneMatch } from '@/lib/standaloneMatchApi';
import { stopTournamentCameraPresence, updateTournamentCameraPresence } from '@/lib/tournamentCameraPresence';
import BroadcastPreviewStage from '@/components/broadcast/BroadcastPreviewStage';
import { requestLocalBroadcastMedia } from '@/lib/broadcastMedia';
import TdLogoManager from '@/components/TdLogoManager';
import type { TdBroadcastLogos } from '@/lib/tdBroadcastLogos';
import './StandaloneBroadcastControls.css';

interface Props {
  match: StoredStandaloneMatch;
  publication: TdtvBroadcastDirectoryEntry | null;
  preparing: boolean;
  onPrepare: () => void;
  onEnd: () => void;
}

export default function StandaloneBroadcastControls({ match, publication, preparing, onPrepare, onEnd }: Props) {
  const user = getCurrentUser();
  const canCamera = canAccessEntitlement(user, 'broadcast.local');
  const canBroadcast = canAccessEntitlement(user, 'broadcast.tdtv');
  const channels = getAllowedBroadcastChannelsForUser(user);
  const [camera, setCamera] = useState('');
  const [microphone, setMicrophone] = useState('');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [channel, setChannel] = useState(() => publication?.channelId ?? channels[0]?.id ?? '');
  const [stream, setStream] = useState<MediaStream | null>(() => broadcastHostSession.stream);
  const [videoActive, setVideoActive] = useState(false);
  const [tdLogos, setTdLogos] = useState<TdBroadcastLogos | null>(null);
  const [muted, setMuted] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const lock = useRef(false);
  const video = useRef<HTMLVideoElement>(null);
  const active = publication && !['ENDED', 'CANCELLED'].includes(publication.status);
  const liveRelay = broadcastHostSession.relay;
  const connected = Boolean(publication && liveRelay && liveRelay.broadcastId === publication.broadcastId &&
    liveRelay.relaySessionId === publication.relaySessionId);
  const handleLogosChange = useCallback((logos: TdBroadcastLogos | null) => setTdLogos(logos), []);

  useEffect(() => {
    if (video.current) video.current.srcObject = stream;
  }, [stream, preparing, active]);

  useEffect(() => {
    const reportError = (event: Event) => {
      const message = (event as CustomEvent<string>).detail;
      if (message) setError(`Camera availability could not be reported: ${message}`);
    };
    window.addEventListener('tdiab:camera-presence-error', reportError);
    return () => window.removeEventListener('tdiab:camera-presence-error', reportError);
  }, []);

  async function connectCamera() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    let next: MediaStream | null = null;
    try {
      if (!canCamera) throw new Error('Your subscription does not include camera broadcasting.');
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera and microphone access is unavailable in this browser.');
      next = await requestLocalBroadcastMedia({
        cameraId: camera, microphoneId: microphone, audio: microphone !== 'none'
      });
      if (!next.getVideoTracks().some((track) => track.readyState === 'live')) throw new Error('The selected camera did not provide a live video track.');
      next.getAudioTracks().forEach((track) => { track.enabled = !muted; });
      const relay = broadcastHostSession.relay;
      if (relay) {
        if (!publication || relay.broadcastId !== publication.broadcastId || relay.relaySessionId !== publication.relaySessionId) {
          throw new Error('Another broadcast is active in this browser. End it before changing cameras.');
        }
        if (!broadcastHostSession.stream?.getAudioTracks().length && next.getAudioTracks().length) {
          throw new Error('A microphone cannot be added to an already live camera-only stream. Connect it before going live.');
        }
        await relay.updateStream(next);
        publishBroadcastLiveStream(relay.channelId, next);
      }
      const previous = broadcastHostSession.stream;
      broadcastHostSession.stream = next;
      setStream(next);
      if (relay) updateTournamentCameraPresence(match.tournamentId, user.id, {
        connectedIds: ['standalone-camera'], selectedId: 'standalone-camera', activeStream: next, networkPlaying: false
      });
      if (previous && previous !== next) previous.getTracks().forEach((track) => track.stop());
      next = null;
      if (navigator.mediaDevices.enumerateDevices) setDevices(await navigator.mediaDevices.enumerateDevices());
      setNote('Camera preview connected.');
    } catch (reason) {
      next?.getTracks().forEach((track) => track.stop());
      setError(reason instanceof Error ? reason.message : 'Unable to access the camera or microphone.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function goLive() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    let session: TdtvBroadcastDirectoryEntry | null = null;
    let activatedHere = false;
    try {
      if (!canBroadcast) throw new Error('Your subscription does not include TDTV broadcasting.');
      if (!agreed) throw new Error('Agree to the broadcast terms before going live.');
      if (!stream?.getVideoTracks().some((track) => track.readyState === 'live')) throw new Error('Connect a camera before going live.');
      await refreshOwnedTdtvBroadcasts();
      const current = getOwnedTdtvBroadcastByTournamentId(match.tournamentId);
      if (current && ['ENDED', 'CANCELLED'].includes(current.status)) throw new Error('This broadcast has ended and cannot be restarted.');
      const existingRelay = broadcastHostSession.relay;
      if (existingRelay) {
        if (current && existingRelay.broadcastId === current.broadcastId && existingRelay.relaySessionId === current.relaySessionId) {
          setNote('This broadcast is already connected.');
          return;
        }
        throw new Error('Another broadcast is active in this browser. End it before starting this match.');
      }
      const selected = channels.find((item) => item.id === channel);
      const assigned = current?.adminAssignedChannel && current.channelId === channel;
      if (!selected && !assigned) throw new Error('Select an eligible TDTV channel.');
      if (current && current.channelId !== channel) throw new Error('This match is already assigned to a different channel.');
      if (current?.status === 'LIVE' || current?.status === 'INTERRUPTED') {
        session = current;
        if (current.status === 'INTERRUPTED') {
          session = await startTdtvBroadcast(current.channelId, current.broadcastId);
          activatedHere = true;
        }
      } else if (current?.status === 'SCHEDULED' || current?.status === 'STANDBY') {
        session = await startTdtvBroadcast(current.channelId, current.broadcastId);
        activatedHere = true;
      } else {
        session = await goLiveStandaloneBroadcast(match, {
          channelId: channel, channelNumber: String(selected?.number ?? current?.channelNumber ?? ''),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
        });
        activatedHere = true;
      }
      const broadcast = session;
      const relay = await createHostChannelRelay(broadcast.channelId, broadcast.broadcastId, broadcast.relaySessionId, stream, setError, () => {
        if (broadcastHostSession.relay?.broadcastId !== broadcast.broadcastId ||
          broadcastHostSession.relay.relaySessionId !== broadcast.relaySessionId) return;
        broadcastHostSession.relay = null;
        setTdtvBroadcastHeartbeatChannel(broadcast.channelId, false);
        clearPublishedBroadcastLiveStream(broadcast.channelId);
        stopTournamentCameraPresence();
        broadcastHostSession.stream?.getTracks().forEach((track) => track.stop());
        broadcastHostSession.stream = null;
        setStream(null);
        setNote('The broadcast relay has disconnected.');
      });
      broadcastHostSession.relay = relay;
      publishBroadcastLiveStream(broadcast.channelId, stream);
      setTdtvBroadcastHeartbeatChannel(broadcast.channelId, true, broadcast.broadcastId, broadcast.relaySessionId);
      updateTournamentCameraPresence(match.tournamentId, user.id, {
        connectedIds: ['standalone-camera'], selectedId: 'standalone-camera', activeStream: stream, networkPlaying: false
      });
      setNote('Live relay connected. Keep this browser open to transmit.');
    } catch (reason) {
      let message = reason instanceof Error ? reason.message : 'Unable to start the broadcast.';
      if (session && activatedHere && !broadcastHostSession.relay) {
        try {
          await setTdtvBroadcastStandby(session.channelId, session.broadcastId);
        } catch (failure) {
          message += ` Unable to return the broadcast to standby: ${failure instanceof Error ? failure.message : 'unknown error'}.`;
        }
      }
      setError(message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function toggleMicrophone() {
    const next = !muted;
    stream?.getAudioTracks().forEach((track) => { track.enabled = !next; });
    setMuted(next);
  }

  return <section className="match-section">
    <h2>Broadcast Controls</h2>
    {!preparing && !active && match.status !== 'COMPLETED' && <button type="button" onClick={onPrepare}>Start Broadcast</button>}
    {(preparing || active) && <>
      <h3>Camera Preparation</h3>
      <p>Broadcast: {publication?.status ?? 'Not started'}{connected ? ' · Relay connected' : ''}</p>
      {error && <p className="match-error" role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
      {!canCamera && <p>Camera access requires an eligible subscription.</p>}
      <BroadcastPreviewStage videoRef={video} videoActive={videoActive} onVideoActiveChange={setVideoActive}
        emptyTitle={stream ? 'Camera connected; waiting for video' : 'Broadcast preview inactive'}
        emptyDetail={stream ? 'A live video track has not started playback yet.' : 'Connect a camera to preview the active feed.'}
        frame={null} tdLogos={tdLogos} />
      {canCamera && <TdLogoManager key={match.tournamentId} ownerId={user.id}
        tournamentId={match.tournamentId} onChange={handleLogosChange} />}
      <div className="match-fields">
        <label>Camera <select value={camera} disabled={busy} onChange={(event) => setCamera(event.target.value)}>
          <option value="">Default camera</option>
          {devices.filter((device) => device.kind === 'videoinput').map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Camera ${index + 1}`}</option>)}
        </select></label>
        <label>Microphone <select value={microphone} disabled={busy} onChange={(event) => setMicrophone(event.target.value)}>
          <option value="">Default microphone</option><option value="none">No microphone</option>
          {devices.filter((device) => device.kind === 'audioinput').map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>)}
        </select></label>
        <label>TDTV channel <select value={publication?.channelId ?? channel} disabled={busy || Boolean(active)} onChange={(event) => setChannel(event.target.value)}>
          {!channels.length && !publication && <option value="">No eligible channel</option>}
          {publication?.adminAssignedChannel && !channels.some((item) => item.id === publication.channelId) && <option value={publication.channelId}>Channel {publication.channelNumber} (assigned)</option>}
          {channels.map((item) => <option key={item.id} value={item.id}>{formatChannelOptionLabel(item)}</option>)}
        </select></label>
      </div>
      <div className="match-actions">
        <button type="button" disabled={busy || !canCamera} onClick={() => void connectCamera()}>{stream ? 'Apply Camera and Microphone' : 'Connect Camera and Microphone'}</button>
        {stream && <button type="button" onClick={toggleMicrophone}>{muted ? 'Unmute Microphone' : 'Mute Microphone'}</button>}
      </div>
      {!connected && (match.status !== 'COMPLETED' || publication?.status === 'LIVE' || publication?.status === 'INTERRUPTED') && <>
        <label className="standalone-broadcast-agreement"><input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} /> I agree to the broadcast terms of service.</label>
        <button type="button" disabled={busy || !canBroadcast || !stream || !agreed} onClick={() => void goLive()}>Go Live</button>
      </>}
      {active && <><p>Confirming the winner does not end this broadcast.</p><button type="button" disabled={busy} onClick={onEnd}>End Broadcast</button></>}
    </>}
  </section>;
}
