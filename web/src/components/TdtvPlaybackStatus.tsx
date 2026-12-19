import { Radio, Rewind } from 'lucide-react';

interface PlaybackStatusProps {
  isLobbyChannel: boolean;
  isVideoReady: boolean;
  isReplay: boolean;
}

export function TdtvPlaybackPill({ isLobbyChannel, isVideoReady, isReplay }: PlaybackStatusProps) {
  const replay = !isLobbyChannel && isVideoReady && isReplay;
  return (
    <span className={`live-pill ${!isLobbyChannel && !isVideoReady ? 'live-pill--standby' : ''} ${replay ? 'live-pill--replay' : ''}`} aria-live="polite">
      {isLobbyChannel ? 'TDTV LOOP' : !isVideoReady ? 'WAITING FOR LIVE' : replay
        ? <><Rewind size={16} aria-hidden="true" /> INSTANT REPLAY</>
        : <><Radio size={16} aria-hidden="true" /> LIVE</>}
    </span>
  );
}

export function TdtvPlaybackControlLabel({ isLobbyChannel, isVideoReady, isReplay }: PlaybackStatusProps) {
  const replay = !isLobbyChannel && isVideoReady && isReplay;
  return (
    <span className={`player-live-label ${isVideoReady ? 'is-live' : ''} ${replay ? 'is-replay' : ''}`}>
      <i aria-hidden="true" /> {isVideoReady ? replay ? 'INSTANT REPLAY' : 'LIVE' : 'STANDBY'}
    </span>
  );
}
