export interface ReplayPlayerSnapshot {
  id: string;
  name: string;
  score: number;
}

export interface ReplayMetadata {
  tournamentId: string;
  tournamentName: string;
  matchId: string | null;
  channelId: string;
  tableNumber: number | null;
  round: number | null;
  stage: string | null;
  players: [ReplayPlayerSnapshot, ReplayPlayerSnapshot];
  raceTo: number | null;
  matchStatus: string | null;
}

export interface ReplaySnapshot {
  offsetMs: number;
  metadata: ReplayMetadata;
}

export interface ReplayClip {
  id: string;
  blob: Blob;
  mimeType: string;
  capturedAt: string;
  durationMs: number;
  selectedStartMs: number;
  selectedEndMs: number;
  initialMetadata: ReplayMetadata | null;
  snapshots: ReplaySnapshot[];
}

interface ReplaySegment {
  blob: Blob;
  startMs: number;
  endMs: number;
  metadata: ReplayMetadata | null;
}

export interface RollingReplayOptions {
  maxDurationMs?: number;
  maxBufferBytes?: number;
  chunkDurationMs?: number;
}

const DEFAULT_MAX_DURATION_MS = 30_000;
const DEFAULT_MAX_BUFFER_BYTES = 32 * 1024 * 1024;
const DEFAULT_CHUNK_DURATION_MS = 1_000;

function createId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `replay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function chooseReplayMimeType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = [
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm',
    'video/mp4'
  ];
  return candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate)) ?? null;
}

export function isReplayCaptureSupported(): boolean {
  return typeof MediaRecorder !== 'undefined' && chooseReplayMimeType() !== null;
}

export class RollingReplayWindow {
  readonly maxDurationMs: number;
  readonly maxBufferBytes: number;
  readonly chunkDurationMs: number;
  private readonly segments: ReplaySegment[] = [];
  private bufferedBytes = 0;

  constructor(options: RollingReplayOptions = {}) {
    this.maxDurationMs = options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;
    this.maxBufferBytes = options.maxBufferBytes ?? DEFAULT_MAX_BUFFER_BYTES;
    this.chunkDurationMs = options.chunkDurationMs ?? DEFAULT_CHUNK_DURATION_MS;
    if (this.maxDurationMs <= 0 || this.maxBufferBytes <= 0 || this.chunkDurationMs <= 0) {
      throw new Error('Replay buffer limits must be positive.');
    }
  }

  get byteLength(): number {
    return this.bufferedBytes;
  }

  get availableDurationMs(): number {
    if (this.segments.length < 1) return 0;
    return Math.max(0, this.segments[this.segments.length - 1].endMs - this.segments[0].startMs);
  }

  clear(): void {
    this.segments.length = 0;
    this.bufferedBytes = 0;
  }

  push(blob: Blob, startMs: number, endMs: number, metadata: ReplayMetadata | null): void {
    if (blob.size === 0 || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return;
    if (blob.size > this.maxBufferBytes) {
      this.clear();
      return;
    }

    this.segments.push({ blob, startMs, endMs, metadata });
    this.bufferedBytes += blob.size;
    const newestEndMs = endMs;
    while (
      this.segments.length > 0 &&
      (newestEndMs - this.segments[0].startMs > this.maxDurationMs ||
        this.bufferedBytes > this.maxBufferBytes)
    ) {
      const expired = this.segments.shift();
      if (expired) this.bufferedBytes -= expired.blob.size;
    }
  }

  capture(nowMs: number, requestedDurationMs = this.maxDurationMs): ReplayClip | null {
    if (this.segments.length === 0 || requestedDurationMs <= 0) return null;
    const lastSegment = this.segments[this.segments.length - 1];
    const targetStartMs = Math.max(
      this.segments[0].startMs,
      lastSegment.endMs - Math.min(requestedDurationMs, this.maxDurationMs)
    );
    const selected = this.segments.filter((segment) => segment.endMs > targetStartMs && segment.startMs < nowMs);
    if (selected.length === 0) return null;

    const clipStartMs = selected[0].startMs;
    const clipEndMs = Math.min(nowMs, selected[selected.length - 1].endMs);
    const initialSnapshot = [...this.segments].reverse().find(
      (segment) => segment.metadata && segment.startMs <= targetStartMs
    );
    const snapshots: ReplaySnapshot[] = [];
    if (initialSnapshot?.metadata) {
      snapshots.push({
        offsetMs: Math.max(0, targetStartMs - clipStartMs),
        metadata: initialSnapshot.metadata
      });
    }
    for (const segment of selected) {
      if (!segment.metadata || segment.startMs < targetStartMs) continue;
      snapshots.push({
        offsetMs: Math.max(0, segment.startMs - clipStartMs),
        metadata: segment.metadata
      });
    }

    return {
      id: createId(),
      blob: new Blob(selected.map((segment) => segment.blob), {
        type: selected.find((segment) => segment.blob.type)?.blob.type ?? 'video/webm'
      }),
      mimeType: selected.find((segment) => segment.blob.type)?.blob.type ?? 'video/webm',
      capturedAt: new Date().toISOString(),
      durationMs: Math.max(0, clipEndMs - clipStartMs),
      selectedStartMs: Math.max(0, targetStartMs - clipStartMs),
      selectedEndMs: Math.max(0, clipEndMs - clipStartMs),
      initialMetadata: initialSnapshot?.metadata ?? selected[0].metadata,
      snapshots
    };
  }
}

export function getReplayMetadataAt(clip: ReplayClip, sourceOffsetMs: number): ReplayMetadata | null {
  let latest = clip.initialMetadata;
  for (const snapshot of clip.snapshots) {
    if (snapshot.offsetMs > sourceOffsetMs) break;
    latest = snapshot.metadata;
  }
  return latest;
}

export class RollingReplayRecorder {
  readonly window: RollingReplayWindow;
  private recorder: MediaRecorder | null = null;
  private startedAtMs = 0;
  private lastSegmentEndMs = 0;

  constructor(
    private readonly getMetadata: () => ReplayMetadata,
    private readonly onProgress: (availableMs: number, bufferedBytes: number) => void,
    private readonly onError: (message: string) => void,
    options: RollingReplayOptions = {}
  ) {
    this.window = new RollingReplayWindow(options);
  }

  start(stream: MediaStream): boolean {
    const mimeType = chooseReplayMimeType();
    if (!mimeType || typeof MediaRecorder === 'undefined') return false;
    if (!stream.getVideoTracks().some((track) => track.readyState === 'live')) {
      this.onError('Instant replay requires an active video track.');
      return false;
    }

    try {
      const recorder = new MediaRecorder(stream, { mimeType });
      this.recorder = recorder;
      this.startedAtMs = performance.now();
      this.lastSegmentEndMs = this.startedAtMs;
      recorder.ondataavailable = (event) => {
        const endMs = performance.now();
        const startMs = Math.max(
          this.startedAtMs,
          this.lastSegmentEndMs || endMs - this.window.chunkDurationMs
        );
        this.lastSegmentEndMs = endMs;
        this.window.push(event.data, startMs, endMs, this.getMetadata());
        this.onProgress(this.window.availableDurationMs, this.window.byteLength);
      };
      recorder.onerror = () => this.onError('The browser could not continue the instant replay buffer.');
      recorder.start(this.window.chunkDurationMs);
      return true;
    } catch (error) {
      this.onError(error instanceof Error ? error.message : 'The browser could not start instant replay recording.');
      return false;
    }
  }

  capture(requestedDurationMs?: number): ReplayClip | null {
    return this.window.capture(performance.now(), requestedDurationMs);
  }

  stop(): void {
    const recorder = this.recorder;
    this.recorder = null;
    if (recorder && recorder.state !== 'inactive') {
      recorder.ondataavailable = null;
      recorder.onerror = null;
      recorder.stop();
    }
    this.window.clear();
    this.onProgress(0, 0);
  }
}
