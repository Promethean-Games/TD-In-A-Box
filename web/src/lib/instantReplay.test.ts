import { describe, expect, it } from 'vitest';
import { getReplayMetadataAt, RollingReplayWindow, type ReplayMetadata } from './instantReplay';

const metadata = (score: number): ReplayMetadata => ({
  tournamentId: 'tournament-1',
  tournamentName: 'Friday Open',
  matchId: 'match-1',
  channelId: 'channel-1',
  tableNumber: 3,
  round: 2,
  stage: 'WINNERS',
  players: [
    { id: 'a', name: 'Player A', score },
    { id: 'b', name: 'Player B', score: 4 }
  ],
  raceTo: 5,
  matchStatus: 'IN_PROGRESS'
});

describe('RollingReplayWindow', () => {
  it('keeps only the configured duration and byte budget', () => {
    const buffer = new RollingReplayWindow({ maxDurationMs: 3_000, maxBufferBytes: 6, chunkDurationMs: 1_000 });
    for (let second = 0; second < 5; second += 1) {
      buffer.push(new Blob(['xx']), second * 1_000, (second + 1) * 1_000, metadata(second));
    }
    expect(buffer.availableDurationMs).toBe(3_000);
    expect(buffer.byteLength).toBe(6);
  });

  it('captures partial footage and retains the snapshot preceding the selected range', () => {
    const buffer = new RollingReplayWindow({ maxDurationMs: 30_000, chunkDurationMs: 1_000 });
    buffer.push(new Blob(['a'], { type: 'video/webm' }), 0, 1_000, metadata(4));
    buffer.push(new Blob(['b'], { type: 'video/webm' }), 1_000, 2_000, metadata(5));

    const clip = buffer.capture(2_000, 30_000);
    expect(clip?.durationMs).toBe(2_000);
    expect(clip?.initialMetadata?.players[0].score).toBe(4);
    expect(clip?.blob.size).toBe(2);
  });

  it('returns the last historical score snapshot at a replay timeline position', () => {
    const buffer = new RollingReplayWindow({ maxDurationMs: 30_000 });
    buffer.push(new Blob(['a']), 0, 1_000, metadata(4));
    buffer.push(new Blob(['b']), 1_000, 2_000, metadata(5));
    const clip = buffer.capture(2_000);
    expect(clip).not.toBeNull();
    expect(getReplayMetadataAt(clip!, 500)?.players[0].score).toBe(4);
    expect(getReplayMetadataAt(clip!, 1_500)?.players[0].score).toBe(5);
  });

  it('does not exceed the byte limit when the next encoded segment is too large', () => {
    const buffer = new RollingReplayWindow({ maxDurationMs: 30_000, maxBufferBytes: 3 });
    buffer.push(new Blob(['1234']), 0, 1_000, metadata(0));
    expect(buffer.byteLength).toBe(0);
    expect(buffer.availableDurationMs).toBe(0);
  });
});
