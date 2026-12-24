import type { HostChannelRelay } from '@/lib/liveRelay';

export const broadcastHostSession: {
  stream: MediaStream | null;
  relay: HostChannelRelay | null;
  pairCode: string;
  stopPairing: (() => Promise<void>) | null;
  introducedRelaySessionId?: string;
} = {
  stream: null,
  relay: null,
  pairCode: '',
  stopPairing: null
};
