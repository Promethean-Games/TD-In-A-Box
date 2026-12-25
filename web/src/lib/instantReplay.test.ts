import { describe, expect, it, vi } from 'vitest';
import {
  createTrimmedReplayClip,
  getReplayMetadataAt,
  RollingReplayWindow,
  RollingReplayRecorder,
  replayStandaloneScore,
  type ReplayClip,
  type ReplayMetadata
} from './instantReplay';
import type { StoredStandaloneMatch } from './standaloneMatchApi';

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

describe('replay audio privacy', () => {
  it('discards a queued raw audio sample when its source is muted', async () => {
    const recorder = new RollingReplayRecorder(() => metadata(0), () => {}, () => {});
    recorder['stopped'] = false;
    const close = vi.fn();
    const sample = { close } as unknown as AudioData;
    let deliver!: (value: ReadableStreamReadResult<AudioData>) => void;
    const reader = {
      read: vi.fn().mockImplementationOnce(() => new Promise<ReadableStreamReadResult<AudioData>>((resolve) => { deliver = resolve; }))
        .mockResolvedValueOnce({ done: true, value: undefined })
    } as unknown as ReadableStreamDefaultReader<AudioData>;
    const encode = vi.fn();
    const encoder = { encode, encodeQueueSize: 0, state: 'configured' } as unknown as AudioEncoder;
    const track = { enabled: true, readyState: 'live' } as MediaStreamTrack;
    const pumping = recorder['pumpAudio'](reader, encoder, track);
    track.enabled = false;
    deliver({ done: false, value: sample });
    await pumping;
    expect(encode).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });
});

function fakeVideoChunk(type: 'key' | 'delta', timestampMs: number, byteValue: number) {
  const bytes = new Uint8Array([byteValue, byteValue + 1]);
  return {
    type,
    timestamp: timestampMs * 1000,
    duration: 33_333,
    byteLength: bytes.byteLength,
    copyTo: (destination: AllowSharedBufferSource) => new Uint8Array(destination as ArrayBuffer).set(bytes)
  } as unknown as EncodedVideoChunk;
}

describe('keyframe-aware replay window', () => {
  it('resolves standalone revisions, corrections, breaker changes and final state across trims and seeks', () => {
    const match: StoredStandaloneMatch = {
      tournamentId: 'match', version: 1, status: 'IN_PROGRESS',
      details: { title: '', venue: 'Hall', city: '', state: '', scheduledStart: '', gameType: '9-Ball',
        payout: 'private payout', displayPayout: false, breakFormat: 'WINNER', openingBreaker: 0,
        players: [{ name: 'Alice', comment: 'Fargo 503', raceTo: 7 }, { name: 'Bob', comment: '', raceTo: 9 }] },
      score: { scores: [5, 5], breaker: 0, breakerRevision: 0, winner: null, history: [] }
    };
    const snapshot = (version: number, scores: [number, number], breaker: 0 | 1, final = false): ReplayMetadata => ({
      ...metadata(scores[0]), standalone: replayStandaloneScore({ ...match, version, status: final ? 'COMPLETED' : 'IN_PROGRESS',
        details: { ...match.details, players: [{ ...match.details.players[0], comment: version === 1 ? 'Fargo 503' : 'APA 6' }, match.details.players[1]] },
        score: { ...match.score, scores, breaker, winner: final ? 0 : null } })
    });
    const states = [snapshot(1, [5, 5], 0), snapshot(2, [6, 5], 1),
      snapshot(3, [5, 5], 0), snapshot(4, [7, 5], 1, true)];
    expect(JSON.stringify(states)).not.toContain('private payout');
    expect(states[0].standalone?.players[0].comment).toBe('Fargo 503');
    const buffer = new RollingReplayWindow();
    buffer.setCodecConfiguration('avc', null, { codec: 'avc1.42001f', codedWidth: 1280, codedHeight: 720 }, null);
    states.forEach((state, index) => buffer.pushVideo(fakeVideoChunk('key', index * 1000, index), 33, state));
    const recorded = buffer['selectPackets'](4000);
    expect(recorded?.snapshots.map((entry) => [entry.offsetMs, entry.metadata.standalone?.revision]))
      .toEqual([[0, 1], [1000, 2], [2000, 3], [3000, 4]]);
    const clip: ReplayClip = { id: 'historical', blob: new Blob(['media']), mimeType: 'video/webm',
      capturedAt: '', durationMs: 4000, selectedStartMs: 0, selectedEndMs: 4000,
      initialMetadata: states[0], snapshots: states.map((entry, index) => ({ offsetMs: index * 1000, metadata: entry })) };
    expect(getReplayMetadataAt(clip, 999)?.standalone?.players.map((p) => p.score)).toEqual([5, 5]);
    expect(getReplayMetadataAt(clip, 999)?.standalone?.players[0].comment).toBe('Fargo 503');
    expect(getReplayMetadataAt(clip, 1000)?.standalone?.players[0].comment).toBe('APA 6');
    expect(getReplayMetadataAt(clip, 1000)?.standalone?.breaker).toBe(1);
    expect(getReplayMetadataAt(clip, 2000)?.standalone?.players[0].score).toBe(5);
    expect(getReplayMetadataAt(clip, 3000)?.standalone?.winner).toBe(0);
    expect(getReplayMetadataAt(clip, 1000)?.standalone?.status).toBe('IN_PROGRESS');
    const trimmed = createTrimmedReplayClip(clip, 1500, 3500, { blob: new Blob(['trim']), durationMs: 2000, mimeType: 'video/webm' });
    expect(getReplayMetadataAt(trimmed, 0)?.standalone?.revision).toBe(2);
    expect(getReplayMetadataAt(trimmed, 500)?.standalone?.revision).toBe(3);
    expect(getReplayMetadataAt(trimmed, 1500)?.standalone?.revision).toBe(4);
    expect(getReplayMetadataAt(trimmed, 0)?.standalone?.players.map((p) => p.raceTo)).toEqual([7, 9]);
    expect(getReplayMetadataAt(trimmed, 0)?.standalone?.players[0].comment).toBe('APA 6');
    expect(getReplayMetadataAt({ ...clip, initialMetadata: null, snapshots: [] }, 500)).toBeNull();
  });
  it('evicts complete GOPs within duration and byte limits', () => {
    const buffer = new RollingReplayWindow({
      maxDurationMs: 3_000,
      maxBufferBytes: 16,
      keyFrameIntervalMs: 1_000
    });
    buffer.setCodecConfiguration('avc', null, { codec: 'avc1.42001f', codedWidth: 1280, codedHeight: 720 }, null);
    for (let second = 0; second < 5; second += 1) {
      buffer.pushVideo(fakeVideoChunk('key', second * 1_000, second), 33.333, metadata(second));
      buffer.pushVideo(fakeVideoChunk('delta', second * 1_000 + 33, second), 33.333, metadata(second));
    }

    expect(buffer.availableDurationMs).toBeLessThanOrEqual(3_000);
    expect(buffer.byteLength).toBeLessThanOrEqual(16);
    expect(buffer.getCaptureWindow(3_000)?.startMs).toBeGreaterThanOrEqual(2_000);
  });

  it('starts selected clips on a key frame and selects the first complete window available', () => {
    const buffer = new RollingReplayWindow({ maxDurationMs: 30_000, keyFrameIntervalMs: 1_000 });
    buffer.setCodecConfiguration('avc', null, { codec: 'avc1.42001f', codedWidth: 1280, codedHeight: 720 }, null);
    buffer.pushVideo(fakeVideoChunk('key', 0, 1), 33.333, metadata(4));
    buffer.pushVideo(fakeVideoChunk('delta', 500, 2), 33.333, metadata(4));
    buffer.pushVideo(fakeVideoChunk('key', 1_000, 3), 33.333, metadata(5));
    buffer.pushVideo(fakeVideoChunk('delta', 1_500, 4), 33.333, metadata(5));
    buffer.pushVideo(fakeVideoChunk('key', 2_000, 5), 33.333, metadata(5));

    const partialCapture = buffer.getCaptureWindow(30_000);
    expect(partialCapture?.startMs).toBe(0);
    expect(partialCapture?.initialMetadata?.players[0].score).toBe(4);
    const shortCapture = buffer.getCaptureWindow(1_200);
    expect(shortCapture?.startMs).toBe(1_000);
  });

  it('tracks historical scoreboard changes by media timestamp', () => {
    const buffer = new RollingReplayWindow({ maxDurationMs: 30_000 });
    buffer.setCodecConfiguration('avc', null, { codec: 'avc1.42001f', codedWidth: 1280, codedHeight: 720 }, null);
    buffer.pushVideo(fakeVideoChunk('key', 0, 1), 33.333, metadata(4));
    buffer.pushVideo(fakeVideoChunk('key', 1_000, 2), 33.333, metadata(5));
    const clip: ReplayClip = {
      id: 'test',
      blob: new Blob(['media']),
      mimeType: 'video/mp4',
      capturedAt: new Date().toISOString(),
      durationMs: 1_000,
      selectedStartMs: 0,
      selectedEndMs: 1_000,
      initialMetadata: metadata(4),
      snapshots: [
        { offsetMs: 0, metadata: metadata(4) },
        { offsetMs: 1_000, metadata: metadata(5) }
      ]
    };
    expect(getReplayMetadataAt(clip, 999)?.players[0].score).toBe(4);
    expect(getReplayMetadataAt(clip, 1_000)?.players[0].score).toBe(5);
  });

  it('keeps the historical scoreboard timeline aligned after trimming', () => {
    const clip: ReplayClip = {
      id: 'trim-test',
      blob: new Blob(['media']),
      mimeType: 'video/webm',
      capturedAt: new Date().toISOString(),
      durationMs: 2_000,
      selectedStartMs: 0,
      selectedEndMs: 2_000,
      initialMetadata: metadata(4),
      snapshots: [
        { offsetMs: 0, metadata: metadata(4) },
        { offsetMs: 1_000, metadata: metadata(5) }
      ]
    };
    const trimmed = createTrimmedReplayClip(clip, 500, 1_500, {
      blob: new Blob(['trimmed'], { type: 'video/webm' }),
      durationMs: 1_000,
      mimeType: 'video/webm'
    });

    expect(trimmed.initialMetadata?.players.map((player) => player.score)).toEqual([4, 4]);
    expect(getReplayMetadataAt(trimmed, 499)?.players.map((player) => player.score)).toEqual([4, 4]);
    expect(getReplayMetadataAt(trimmed, 500)?.players.map((player) => player.score)).toEqual([5, 4]);
    expect(trimmed.selectedStartMs).toBe(0);
    expect(trimmed.selectedEndMs).toBe(1_000);
  });

  it('rejects capture when the first independently decodable keyframe has expired', () => {
    const buffer = new RollingReplayWindow({
      maxDurationMs: 2_000,
      maxBufferBytes: 5,
      keyFrameIntervalMs: 1_000
    });
    buffer.setCodecConfiguration('avc', null, { codec: 'avc1.42001f', codedWidth: 1280, codedHeight: 720 }, null);
    buffer.pushVideo(fakeVideoChunk('key', 0, 1), 33.333, metadata(0));
    buffer.pushVideo(fakeVideoChunk('delta', 500, 2), 33.333, metadata(0));
    buffer.pushVideo(fakeVideoChunk('delta', 1_000, 3), 33.333, metadata(0));
    buffer.pushVideo(fakeVideoChunk('delta', 1_500, 4), 33.333, metadata(0));

    expect(buffer.getCaptureWindow(2_000)).toBeNull();
  });
});
