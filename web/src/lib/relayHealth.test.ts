import { describe, expect, it, vi } from 'vitest';
import { createRelayHealth, videoStats } from './relayHealth';

describe('WebRTC diagnostics', () => {
  it('collects only video byte and frame counters, not candidate addresses or SDP', async () => {
    const report = new Map([
      ['video', { type: 'outbound-rtp', kind: 'video', bytesSent: 1234, framesEncoded: 32 }],
      ['audio', { type: 'outbound-rtp', kind: 'audio', bytesSent: 900 }],
      ['candidate', { type: 'local-candidate', address: '192.0.2.1', usernameFragment: 'secret' }]
    ]);
    const peer = { getStats: vi.fn().mockResolvedValue(report) } as unknown as RTCPeerConnection;
    expect(await videoStats([peer], 'outbound-rtp')).toEqual({ bytes: 1234, frames: 32 });
    expect(await videoStats([peer], 'inbound-rtp')).toEqual({ bytes: null, frames: null });
    const callback = vi.fn();
    const health = createRelayHealth(callback);
    health.update({ bytes: 1234, frames: 32 });
    expect(JSON.stringify(callback.mock.lastCall)).not.toMatch(/192\.0\.2\.1|secret/);
  });

  it('aggregates inbound video counters and lets a remounted consumer subscribe and unsubscribe', async () => {
    const report = new Map([
      ['video', { type: 'inbound-rtp', mediaType: 'video', bytesReceived: 45, framesDecoded: 3 }],
      ['remote', { type: 'inbound-rtp', kind: 'video', bytesReceived: 999, isRemote: true }]
    ]);
    const peer = { getStats: vi.fn().mockResolvedValue(report) } as unknown as RTCPeerConnection;
    expect(await videoStats([peer, peer], 'inbound-rtp')).toEqual({ bytes: 90, frames: 6 });
    const health = createRelayHealth();
    health.update({ requests: 2 });
    const listener = vi.fn();
    const unsubscribe = health.subscribe(listener);
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ requests: 2 }));
    unsubscribe();
    health.update({ requests: 3 });
    expect(listener).toHaveBeenCalledOnce();
  });
});
