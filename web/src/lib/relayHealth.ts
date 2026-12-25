export interface RelayHealth {
  signaling: string;
  turn: string;
  requests: number;
  peers: number;
  track: string;
  ice: string;
  connection: string;
  offer: string;
  answer: string;
  candidatesSent: number;
  candidatesReceived: number;
  candidateSendFailures: number;
  bytes: number | null;
  frames: number | null;
  statsError: boolean;
}

export function initialRelayHealth(): RelayHealth {
  return {
    signaling: 'Not connected', turn: 'Not requested', requests: 0, peers: 0,
    track: 'Not available', ice: 'Not available', connection: 'Not available',
    offer: 'Not received', answer: 'Not sent', candidatesSent: 0,
    candidatesReceived: 0, candidateSendFailures: 0, bytes: null, frames: null, statsError: false
  };
}

export type RelayHealthCallback = (value: RelayHealth) => void;

export function createRelayHealth(callback?: RelayHealthCallback) {
  let state = initialRelayHealth();
  const listeners = new Set<RelayHealthCallback>();
  if (callback) listeners.add(callback);
  return {
    update(patch: Partial<RelayHealth>) {
      state = { ...state, ...patch };
      listeners.forEach((listener) => listener({ ...state }));
    },
    get: () => state,
    subscribe(listener: RelayHealthCallback) {
      listeners.add(listener);
      listener({ ...state });
      return () => { listeners.delete(listener); };
    }
  };
}

export async function videoStats(peers: RTCPeerConnection[], direction: 'outbound-rtp' | 'inbound-rtp') {
  let bytes = 0;
  let frames = 0;
  let foundBytes = false;
  let foundFrames = false;
  for (const peer of peers) {
    const report = await peer.getStats();
    report.forEach((entry: RTCStats & { kind?: string; mediaType?: string; bytesSent?: number;
      bytesReceived?: number; framesEncoded?: number; framesDecoded?: number; isRemote?: boolean }) => {
      if (entry.type !== direction || entry.isRemote || (entry.kind ?? entry.mediaType) !== 'video') return;
      const byteValue = direction === 'outbound-rtp' ? entry.bytesSent : entry.bytesReceived;
      const frameValue = direction === 'outbound-rtp' ? entry.framesEncoded : entry.framesDecoded;
      if (typeof byteValue === 'number') { bytes += byteValue; foundBytes = true; }
      if (typeof frameValue === 'number') { frames += frameValue; foundFrames = true; }
    });
  }
  return { bytes: foundBytes ? bytes : null, frames: foundFrames ? frames : null };
}
