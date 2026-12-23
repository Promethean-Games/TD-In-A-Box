import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ channel: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: { channel: mocks.channel }
}));

import { createPairSignalClient } from './webrtcPairing';

describe('phone camera signaling', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('surfaces a configured Supabase connection failure rather than using a local-only channel', async () => {
    const unsubscribe = vi.fn().mockResolvedValue('ok');
    const channel = {
      on: vi.fn(),
      subscribe: (callback: (status: string, error?: Error) => void) => callback('CHANNEL_ERROR', new Error('Signaling unavailable')),
      unsubscribe
    };
    mocks.channel.mockReturnValue(channel);
    const broadcastChannel = vi.fn();
    vi.stubGlobal('window', { BroadcastChannel: broadcastChannel });
    vi.stubGlobal('BroadcastChannel', broadcastChannel);

    await expect(createPairSignalClient('ABC234', vi.fn())).rejects.toThrow('Signaling unavailable');
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(broadcastChannel).not.toHaveBeenCalled();
  });
});
