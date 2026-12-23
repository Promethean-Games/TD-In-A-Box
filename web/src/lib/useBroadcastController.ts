import { useCallback, useEffect, useRef } from 'react';
import { clearPublishedBroadcastLiveStream, publishBroadcastLiveStream } from '@/lib/broadcast';
import { broadcastHostSession } from '@/lib/broadcastHostSession';
import {
  cancelTdtvBroadcast, endTdtvBroadcast, getOwnedTdtvBroadcastByTournamentId,
  goLiveTdtvBroadcast, refreshOwnedTdtvBroadcasts, setTdtvBroadcastHeartbeatChannel,
  setTdtvBroadcastStandby, startTdtvBroadcast,
  type TdtvBroadcastDirectoryEntry, type TdtvBroadcastPublishInput
} from '@/lib/broadcastDirectory';
import { goLiveStandaloneBroadcast, type StandaloneBroadcastTarget, type StoredStandaloneMatch } from '@/lib/standaloneMatchApi';
import { stopTournamentCameraPresence } from '@/lib/tournamentCameraPresence';
import { createHostChannelRelay, type HostChannelRelay } from '@/lib/liveRelay';

export type BroadcastStart =
  | { eventType: 'STANDARD'; input: TdtvBroadcastPublishInput }
  | { eventType: 'STANDALONE_MATCH'; match: StoredStandaloneMatch; target: StandaloneBroadcastTarget;
      validate?: (current: TdtvBroadcastDirectoryEntry | null) => void };

export interface BroadcastStartResult {
  publication: TdtvBroadcastDirectoryEntry;
  activated: boolean;
}

export function useBroadcastController() {
  const starting = useRef(false);
  const terminating = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const prepareLive = useCallback(async (event: BroadcastStart): Promise<BroadcastStartResult> => {
    if (starting.current) throw new Error('A broadcast is already starting.');
    starting.current = true;
    try {
      if (event.eventType === 'STANDARD') {
        return { publication: await goLiveTdtvBroadcast(event.input), activated: true };
      }
      await refreshOwnedTdtvBroadcasts();
      const current = getOwnedTdtvBroadcastByTournamentId(event.match.tournamentId);
      event.validate?.(current);
      if (current && ['ENDED', 'CANCELLED'].includes(current.status)) {
        throw new Error('This broadcast has ended and cannot be restarted.');
      }
      if (current && current.channelId !== event.target.channelId) {
        throw new Error('This match is already assigned to a different channel.');
      }
      if (current?.status === 'LIVE') return { publication: current, activated: false };
      if (current && ['INTERRUPTED', 'SCHEDULED', 'STANDBY'].includes(current.status)) {
        return { publication: await startTdtvBroadcast(current.channelId, current.broadcastId), activated: true };
      }
      return { publication: await goLiveStandaloneBroadcast(event.match, event.target), activated: true };
    } finally {
      starting.current = false;
    }
  }, []);

  const activate = useCallback((publication: TdtvBroadcastDirectoryEntry, stream: MediaStream | null) => {
    setTdtvBroadcastHeartbeatChannel(publication.channelId, true, publication.broadcastId, publication.relaySessionId);
    if (stream) publishBroadcastLiveStream(publication.channelId, stream);
  }, []);

  const openRelay = useCallback(async (
    publication: TdtvBroadcastDirectoryEntry, stream: MediaStream,
    onError: (message: string) => void, onClosed?: () => void
  ): Promise<HostChannelRelay> => {
    const relay = await createHostChannelRelay(
      publication.channelId, publication.broadcastId, publication.relaySessionId, stream, onError, onClosed
    );
    if (!mounted.current) {
      await relay.stop();
      throw new Error('Broadcast preparation closed before the relay connected.');
    }
    broadcastHostSession.relay = relay;
    return relay;
  }, []);

  const closeRelay = useCallback(async (relay: HostChannelRelay) => {
    try {
      await relay.stop();
    } finally {
      if (broadcastHostSession.relay === relay) broadcastHostSession.relay = null;
    }
  }, []);

  const standby = useCallback(async (publication: TdtvBroadcastDirectoryEntry) => {
    await setTdtvBroadcastStandby(publication.channelId, publication.broadcastId);
    setTdtvBroadcastHeartbeatChannel(publication.channelId, false);
    clearPublishedBroadcastLiveStream(publication.channelId);
  }, []);

  const terminate = useCallback(async (publication: TdtvBroadcastDirectoryEntry, options: {
    cancelScheduled: boolean;
    releaseMedia: boolean;
  }) => {
    if (terminating.current) throw new Error('This broadcast is already ending.');
    terminating.current = true;
    try {
      if (options.cancelScheduled && ['SCHEDULED', 'STANDBY'].includes(publication.status)) {
        await cancelTdtvBroadcast(publication.channelId, publication.broadcastId);
      } else {
        await endTdtvBroadcast(publication.channelId, publication.broadcastId);
      }
      setTdtvBroadcastHeartbeatChannel(publication.channelId, false);
      clearPublishedBroadcastLiveStream(publication.channelId);
      const relay = broadcastHostSession.relay;
      if (options.releaseMedia && relay?.broadcastId === publication.broadcastId &&
        relay.relaySessionId === publication.relaySessionId) {
        try {
          await closeRelay(relay);
        } finally {
          if (broadcastHostSession.relay === relay) broadcastHostSession.relay = null;
          stopTournamentCameraPresence();
          broadcastHostSession.stream?.getTracks().forEach((track) => track.stop());
          broadcastHostSession.stream = null;
        }
      }
    } finally {
      terminating.current = false;
    }
  }, [closeRelay]);

  return { prepareLive, activate, openRelay, closeRelay, standby, terminate };
}
