import type { StandaloneMatchDetails, MatchPlayer } from '@/lib/standaloneMatch';
import type { StandaloneMatchStatus, StoredStandaloneMatch } from '@/lib/standaloneMatchApi';

export interface ReplayPlayerSnapshot {
  id: string;
  name: string;
  score: number;
}

export interface TrimReplayResult {
  blob: Blob;
  durationMs: number;
  mimeType: string;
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
  standalone?: ReplayStandaloneScore | null;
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

export interface RollingReplayOptions {
  maxDurationMs?: number;
  maxBufferBytes?: number;
  maxClipBytes?: number;
  keyFrameIntervalMs?: number;
  videoBitrate?: number;
}

export interface ReplayRuntimeCapabilities {
  supported: boolean;
  reason: string | null;
  videoCodec: 'avc' | 'vp9' | 'vp8' | null;
  audioCodec: 'aac' | 'opus' | null;
  container: 'mp4' | 'webm' | null;
}

export interface ReplayCaptureWindow {
  startMs: number;
  endMs: number;
  videoPacketCount: number;
  audioPacketCount: number;
  initialMetadata: ReplayMetadata | null;
}

interface StoredPacket {
  data: Uint8Array;
  type: 'key' | 'delta';
  timestampMs: number;
  durationMs: number;
  sequenceNumber: number;
}

interface ReplayPacketSelection {
  video: StoredPacket[];
  audio: StoredPacket[];
  startMs: number;
  endMs: number;
  snapshots: ReplaySnapshot[];
  initialMetadata: ReplayMetadata | null;
  videoConfig: VideoDecoderConfig;
  audioConfig: AudioDecoderConfig | null;
  videoCodec: 'avc' | 'vp9' | 'vp8';
  audioCodec: 'aac' | 'opus' | null;
  container: 'mp4' | 'webm';
}

const DEFAULT_MAX_DURATION_MS = 30_000;
const DEFAULT_MAX_BUFFER_BYTES = 32 * 1024 * 1024;
const DEFAULT_MAX_CLIP_BYTES = 32 * 1024 * 1024;
const DEFAULT_KEYFRAME_INTERVAL_MS = 1_000;
const DEFAULT_VIDEO_BITRATE = 4_000_000;
const DEFAULT_VIDEO_CODECS: Array<'avc' | 'vp9' | 'vp8'> = ['avc', 'vp9', 'vp8'];

function createId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `replay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function videoCodecString(codec: 'avc' | 'vp9' | 'vp8'): string {
  if (codec === 'avc') return 'avc1.42001f';
  if (codec === 'vp9') return 'vp09.00.31.08';
  return 'vp8';
}

function audioCodecString(codec: 'aac' | 'opus'): string {
  return codec === 'aac' ? 'mp4a.40.2' : 'opus';
}

function decoderConfigDescription(config: VideoDecoderConfig | AudioDecoderConfig): VideoDecoderConfig | AudioDecoderConfig {
  return { ...config };
}

export async function detectReplayCapabilities(stream?: MediaStream | null): Promise<ReplayRuntimeCapabilities> {
  if (
    typeof MediaStreamTrackProcessor === 'undefined' ||
    typeof VideoEncoder === 'undefined'
  ) {
    return {
      supported: false,
      reason: 'This browser does not provide MediaStreamTrackProcessor and WebCodecs encoders.',
      videoCodec: null,
      audioCodec: null,
      container: null
    };
  }

  const videoTrack = stream?.getVideoTracks()[0];
  const videoSettings = videoTrack?.getSettings();
  const width = Math.max(2, videoSettings?.width ?? 1280);
  const height = Math.max(2, videoSettings?.height ?? 720);
  const frameRate = Math.max(1, Math.min(60, videoSettings?.frameRate ?? 30));
  const videoBitrate = Math.max(750_000, Math.min(5_000_000, DEFAULT_VIDEO_BITRATE));
  const { canEncodeAudio, canEncodeVideo, Quality } = await import('mediabunny');
  const hasAudioTrack = Boolean(stream?.getAudioTracks().some((track) => track.readyState === 'live'));
  if (hasAudioTrack && typeof AudioEncoder === 'undefined') {
    return {
      supported: false,
      reason: 'This browser cannot encode synchronized replay audio.',
      videoCodec: null,
      audioCodec: null,
      container: null
    };
  }

  const audioChannels = Math.max(
    1,
    Math.min(2, stream?.getAudioTracks().find((track) => track.readyState === 'live')?.getSettings().channelCount ?? 2)
  );
  const codecPairs: Array<{
    videoCodec: 'avc' | 'vp9' | 'vp8';
    audioCodec: 'aac' | 'opus' | null;
    container: 'mp4' | 'webm';
  }> = [];
  for (const videoCodec of DEFAULT_VIDEO_CODECS) {
    const container = videoCodec === 'avc' ? 'mp4' : 'webm';
    if (!hasAudioTrack) {
      codecPairs.push({ videoCodec, audioCodec: null, container });
      continue;
    }
    const audioCodec = container === 'mp4' ? 'aac' : 'opus';
    codecPairs.push({ videoCodec, audioCodec, container });
  }
  for (const pair of codecPairs) {
    try {
      const videoSupported = await canEncodeVideo(pair.videoCodec, {
        width,
        height,
        frameRate,
        quality: new Quality({ bitrate: videoBitrate }),
        latencyMode: 'realtime'
      });
      if (!videoSupported) continue;
      if (pair.audioCodec && !await canEncodeAudio(pair.audioCodec, {
        numberOfChannels: audioChannels,
        sampleRate: 48_000,
        quality: new Quality({ bitrate: 128_000 })
      })) continue;
      return {
        supported: true,
        reason: null,
        videoCodec: pair.videoCodec,
        audioCodec: pair.audioCodec,
        container: pair.container
      };
    } catch {
      continue;
    }
  }

  return {
    supported: false,
    reason: hasAudioTrack
      ? 'No supported synchronized audio and video codec pair was found for this device.'
      : 'No supported WebCodecs video encoder was found for this device.',
    videoCodec: null,
    audioCodec: null,
    container: null
  };
}

export function isReplayCaptureSupported(): boolean {
  return (
    typeof MediaStreamTrackProcessor !== 'undefined' &&
    typeof VideoEncoder !== 'undefined'
  );
}

export class RollingReplayWindow {
  readonly maxDurationMs: number;
  readonly maxBufferBytes: number;
  readonly maxClipBytes: number;
  readonly keyFrameIntervalMs: number;
  readonly videoBitrate: number;

  private readonly videoPackets: StoredPacket[] = [];
  private readonly audioPackets: StoredPacket[] = [];
  private readonly metadataSnapshots: Array<{ timestampMs: number; metadata: ReplayMetadata }> = [];
  private videoDecoderConfig: VideoDecoderConfig | null = null;
  private audioDecoderConfig: AudioDecoderConfig | null = null;
  private latestVideoTimestampMs = 0;
  private bufferedBytes = 0;
  private nextVideoSequence = 0;
  private nextAudioSequence = 0;
  videoCodec: 'avc' | 'vp9' | 'vp8' = 'avc';
  audioCodec: 'aac' | 'opus' | null = 'aac';
  container: 'mp4' | 'webm' = 'mp4';

  constructor(options: RollingReplayOptions = {}) {
    this.maxDurationMs = options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS;
    this.maxBufferBytes = options.maxBufferBytes ?? DEFAULT_MAX_BUFFER_BYTES;
    this.maxClipBytes = options.maxClipBytes ?? DEFAULT_MAX_CLIP_BYTES;
    this.keyFrameIntervalMs = options.keyFrameIntervalMs ?? DEFAULT_KEYFRAME_INTERVAL_MS;
    this.videoBitrate = options.videoBitrate ?? DEFAULT_VIDEO_BITRATE;
    if (
      this.maxDurationMs <= 0 ||
      this.maxBufferBytes <= 0 ||
      this.maxClipBytes <= 0 ||
      this.keyFrameIntervalMs <= 0 ||
      this.videoBitrate <= 0
    ) {
      throw new Error('Replay buffer limits and encoder settings must be positive.');
    }
  }

  get byteLength(): number {
    return this.bufferedBytes;
  }

  get availableDurationMs(): number {
    const firstKeyframe = this.videoPackets.find((packet) => packet.type === 'key');
    return firstKeyframe ? Math.max(0, this.latestVideoTimestampMs - firstKeyframe.timestampMs) : 0;
  }

  setCodecConfiguration(
    videoCodec: 'avc' | 'vp9' | 'vp8',
    audioCodec: 'aac' | 'opus' | null,
    videoConfig: VideoDecoderConfig,
    audioConfig: AudioDecoderConfig | null
  ): void {
    this.videoCodec = videoCodec;
    this.audioCodec = audioCodec;
    this.container = videoCodec === 'avc' && (!audioCodec || audioCodec === 'aac') ? 'mp4' : 'webm';
    this.videoDecoderConfig = decoderConfigDescription(videoConfig) as VideoDecoderConfig;
    this.audioDecoderConfig = audioConfig
      ? decoderConfigDescription(audioConfig) as AudioDecoderConfig
      : null;
  }

  pushVideo(
    chunk: EncodedVideoChunk,
    durationMs: number,
    metadata: ReplayMetadata,
    decoderConfig?: VideoDecoderConfig
  ): void {
    if (decoderConfig) {
      this.videoDecoderConfig = decoderConfigDescription(decoderConfig) as VideoDecoderConfig;
    }
    if (!this.videoDecoderConfig || !Number.isFinite(chunk.timestamp)) return;
    const timestampMs = chunk.timestamp / 1000;
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    const priorSnapshot = this.metadataSnapshots[this.metadataSnapshots.length - 1];
    if (!priorSnapshot || JSON.stringify(priorSnapshot.metadata) !== JSON.stringify(metadata)) {
      this.metadataSnapshots.push({ timestampMs, metadata });
    }
    this.latestVideoTimestampMs = Math.max(this.latestVideoTimestampMs, timestampMs + durationMs);
    const packet: StoredPacket = {
      data,
      type: chunk.type,
      timestampMs,
      durationMs,
      sequenceNumber: this.nextVideoSequence++
    };
    this.videoPackets.push(packet);
    this.bufferedBytes += data.byteLength;
    this.evict();
  }

  pushAudio(chunk: EncodedAudioChunk, durationMs: number, decoderConfig?: AudioDecoderConfig): void {
    if (decoderConfig) {
      this.audioDecoderConfig = decoderConfigDescription(decoderConfig) as AudioDecoderConfig;
    }
    if (!this.audioDecoderConfig || !Number.isFinite(chunk.timestamp)) return;
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    this.audioPackets.push({
      data,
      type: chunk.type,
      timestampMs: chunk.timestamp / 1000,
      durationMs,
      sequenceNumber: this.nextAudioSequence++
    });
    this.bufferedBytes += data.byteLength;
    this.evict();
  }

  clear(): void {
    this.videoPackets.length = 0;
    this.audioPackets.length = 0;
    this.metadataSnapshots.length = 0;
    this.videoDecoderConfig = null;
    this.audioDecoderConfig = null;
    this.latestVideoTimestampMs = 0;
    this.bufferedBytes = 0;
    this.nextVideoSequence = 0;
    this.nextAudioSequence = 0;
  }

  async capture(requestedDurationMs = this.maxDurationMs): Promise<ReplayClip | null> {
    const selection = this.selectPackets(requestedDurationMs);
    if (!selection) return null;
    const { blob, durationMs } = await muxAndValidate(selection, this.maxClipBytes);
    return {
      id: createId(),
      blob,
      mimeType: blob.type,
      capturedAt: new Date().toISOString(),
      durationMs,
      selectedStartMs: 0,
      selectedEndMs: durationMs,
      initialMetadata: selection.initialMetadata,
      snapshots: selection.snapshots
    };
  }

  getCaptureWindow(requestedDurationMs = this.maxDurationMs): ReplayCaptureWindow | null {
    const selection = this.selectPackets(requestedDurationMs);
    if (!selection) return null;
    return {
      startMs: selection.startMs,
      endMs: selection.endMs,
      videoPacketCount: selection.video.length,
      audioPacketCount: selection.audio.length,
      initialMetadata: selection.initialMetadata
    };
  }

  private selectPackets(requestedDurationMs: number): ReplayPacketSelection | null {
    if (
      this.videoPackets.length === 0 ||
      !this.videoDecoderConfig ||
      requestedDurationMs <= 0 ||
      !this.videoPackets.some((packet) => packet.type === 'key')
    ) return null;
    const targetStartMs = Math.max(
      this.videoPackets[0].timestampMs,
      this.latestVideoTimestampMs - Math.min(requestedDurationMs, this.maxDurationMs)
    );
    const startPacket = this.videoPackets.find(
      (packet) => packet.type === 'key' && packet.timestampMs >= targetStartMs
    );
    if (!startPacket) return null;
    const endMs = this.latestVideoTimestampMs;
    const video = this.videoPackets.filter(
      (packet) => packet.timestampMs >= startPacket.timestampMs && packet.timestampMs < endMs
    );
    if (video.length === 0 || video[0].type !== 'key') return null;
    const audio = this.audioPackets.filter(
      (packet) => packet.timestampMs + packet.durationMs > startPacket.timestampMs &&
        packet.timestampMs < endMs
    );
    const totalBytes = video.reduce((sum, packet) => sum + packet.data.byteLength, 0) +
      audio.reduce((sum, packet) => sum + packet.data.byteLength, 0);
    if (totalBytes > this.maxClipBytes || (this.audioCodec && !this.audioDecoderConfig)) return null;
    let metadataIndex = -1;
    for (let index = this.metadataSnapshots.length - 1; index >= 0; index -= 1) {
      if (this.metadataSnapshots[index].timestampMs <= startPacket.timestampMs) {
        metadataIndex = index;
        break;
      }
    }
    const initialMetadata = metadataIndex >= 0
      ? this.metadataSnapshots[metadataIndex].metadata
      : null;
    const snapshots = this.metadataSnapshots
      .filter((snapshot) => snapshot.timestampMs >= startPacket.timestampMs && snapshot.timestampMs < endMs)
      .map((snapshot) => ({
        offsetMs: snapshot.timestampMs - startPacket.timestampMs,
        metadata: snapshot.metadata
      }));
    if (initialMetadata && snapshots[0]?.offsetMs !== 0) {
      snapshots.unshift({ offsetMs: 0, metadata: initialMetadata });
    }
    return {
      video,
      audio,
      startMs: startPacket.timestampMs,
      endMs,
      snapshots,
      initialMetadata,
      videoConfig: this.videoDecoderConfig,
      audioConfig: this.audioDecoderConfig,
      videoCodec: this.videoCodec,
      audioCodec: this.audioCodec,
      container: this.container
    };
  }

  private evict(): void {
    const oldestAllowedTimestamp = this.latestVideoTimestampMs - this.maxDurationMs;
    while (
      this.videoPackets.length > 0 &&
      this.videoPackets[0].timestampMs < oldestAllowedTimestamp
    ) {
      const expired = this.videoPackets.shift();
      if (expired) this.bufferedBytes -= expired.data.byteLength;
    }
    if (this.videoPackets.length > 0 && this.videoPackets[0].type !== 'key') {
      const nextKeyframeIndex = this.videoPackets.findIndex((packet) => packet.type === 'key');
      if (nextKeyframeIndex > 0) {
        for (const packet of this.videoPackets.splice(0, nextKeyframeIndex)) {
          this.bufferedBytes -= packet.data.byteLength;
        }
      }
    }
    const firstVideoTimestamp = this.videoPackets[0]?.timestampMs ?? this.latestVideoTimestampMs;
    while (
      this.audioPackets.length > 0 &&
      this.audioPackets[0].timestampMs + this.audioPackets[0].durationMs < firstVideoTimestamp
    ) {
      const expired = this.audioPackets.shift();
      if (expired) this.bufferedBytes -= expired.data.byteLength;
    }
    while (this.bufferedBytes > this.maxBufferBytes) {
      const firstVideo = this.videoPackets[0];
      const nextVideoKeyIndex = this.videoPackets.findIndex(
        (packet, index) => index > 0 && packet.type === 'key'
      );
      if (nextVideoKeyIndex > 0) {
        for (const packet of this.videoPackets.splice(0, nextVideoKeyIndex)) {
          this.bufferedBytes -= packet.data.byteLength;
        }
        const firstTimestamp = this.videoPackets[0]?.timestampMs ?? this.latestVideoTimestampMs;
        while (this.audioPackets.length && this.audioPackets[0].timestampMs < firstTimestamp) {
          const expired = this.audioPackets.shift();
          if (expired) this.bufferedBytes -= expired.data.byteLength;
        }
        continue;
      }
      const oldestAudio = this.audioPackets[0];
      if (oldestAudio && (!firstVideo || oldestAudio.timestampMs < firstVideo.timestampMs)) {
        this.audioPackets.shift();
        this.bufferedBytes -= oldestAudio.data.byteLength;
      } else {
        const expired = this.videoPackets.shift();
        if (expired) this.bufferedBytes -= expired.data.byteLength;
      }
    }
    const firstTimestamp = this.videoPackets[0]?.timestampMs ?? this.latestVideoTimestampMs;
    while (this.metadataSnapshots.length > 1 && this.metadataSnapshots[1].timestampMs < firstTimestamp) {
      this.metadataSnapshots.shift();
    }
  }
}

async function muxAndValidate(
  selection: ReplayPacketSelection,
  maxClipBytes: number
): Promise<{ blob: Blob; durationMs: number }> {
  const {
    BufferTarget,
    EncodedAudioPacketSource,
    EncodedPacket,
    EncodedVideoPacketSource,
    Mp4OutputFormat,
    Output,
    WebMOutputFormat
  } = await import('mediabunny');
  const target = new BufferTarget();
  const output = new Output({
    format: selection.container === 'mp4' ? new Mp4OutputFormat() : new WebMOutputFormat(),
    target
  });
  const videoSource = new EncodedVideoPacketSource(selection.videoCodec);
  const audioSource = selection.audioCodec
    ? new EncodedAudioPacketSource(selection.audioCodec)
    : null;
  output.addVideoTrack(videoSource, {
    frameRate: 30,
    bitrate: 4_000_000,
    maximumPacketCount: selection.video.length + 2
  });
  if (audioSource) {
    output.addAudioTrack(audioSource, {
      bitrate: 128_000,
      maximumPacketCount: selection.audio.length + 2
    });
  }
  await output.start();
  try {
    for (let index = 0; index < selection.video.length; index += 1) {
      const packet = selection.video[index];
      await videoSource.add(
        new EncodedPacket(
          packet.data,
          packet.type,
          (packet.timestampMs - selection.startMs) / 1000,
          packet.durationMs / 1000,
          packet.sequenceNumber
        ),
        index === 0
          ? {
              decoderConfig: selection.videoConfig
            }
          : undefined
      );
    }
    if (audioSource && selection.audioConfig) {
      for (let index = 0; index < selection.audio.length; index += 1) {
        const packet = selection.audio[index];
        await audioSource.add(
          new EncodedPacket(
            packet.data,
            packet.type,
            (packet.timestampMs - selection.startMs) / 1000,
            packet.durationMs / 1000,
            packet.sequenceNumber
          ),
          index === 0
            ? {
                decoderConfig: selection.audioConfig
              }
            : undefined
        );
      }
    }
    videoSource.close();
    audioSource?.close();
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  }
  const bytes = target.buffer;
  if (!bytes || bytes.byteLength === 0 || bytes.byteLength > maxClipBytes) {
    throw new Error('The replay media output is empty or exceeds the temporary clip limit.');
  }
  const mimeType = selection.container === 'mp4' ? 'video/mp4' : 'video/webm';
  const blob = new Blob([bytes], { type: mimeType });
  const validation = await validateReplayBlob(blob);
  return { blob, durationMs: validation.durationMs };
}

export async function trimReplayClip(
  clip: ReplayClip,
  startMs: number,
  endMs: number,
  maxOutputBytes = DEFAULT_MAX_CLIP_BYTES
): Promise<TrimReplayResult> {
  const clampedStartMs = Math.max(0, Math.min(clip.durationMs, startMs));
  const clampedEndMs = Math.max(clampedStartMs, Math.min(clip.durationMs, endMs));
  if (clampedEndMs - clampedStartMs < 250) {
    throw new Error('Select at least 0.25 seconds of replay to create a playable clip.');
  }
  const {
    ALL_FORMATS,
    BufferTarget,
    BlobSource,
    Conversion,
    Input,
    Mp4OutputFormat,
    Output,
    Quality,
    WebMOutputFormat,
    canEncodeAudio,
    canEncodeVideo
  } = await import('mediabunny');
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(clip.blob) });
  const target = new BufferTarget();
  let output: import('mediabunny').Output | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let context: CanvasRenderingContext2D | null = null;
  try {
    if (!await input.canRead()) throw new Error('The captured replay container cannot be read for trimming.');
    const inputVideoTrack = await input.getPrimaryVideoTrack();
    if (!inputVideoTrack) throw new Error('The captured replay does not contain a video track.');
    const inputAudioTrack = await input.getPrimaryAudioTrack();
    const isMp4 = clip.mimeType.includes('mp4');
    const videoCodec = isMp4 ? 'avc' : inputVideoTrack.codec === 'vp8' ? 'vp8' : 'vp9';
    const audioCodec = isMp4 ? 'aac' : 'opus';
    if (!await canEncodeVideo(videoCodec, {
      width: inputVideoTrack.displayWidth,
      height: inputVideoTrack.displayHeight,
      quality: new Quality({ bitrate: 4_000_000 })
    })) {
      throw new Error(`This device cannot locally encode trimmed ${videoCodec.toUpperCase()} replay media.`);
    }
    if (inputAudioTrack && !await canEncodeAudio(audioCodec, {
      numberOfChannels: Math.min(2, inputAudioTrack.numberOfChannels),
      sampleRate: inputAudioTrack.sampleRate,
      quality: new Quality({ bitrate: 128_000 })
    })) {
      throw new Error(`This device cannot locally encode trimmed ${audioCodec.toUpperCase()} replay audio.`);
    }
    output = new Output({
      format: isMp4 ? new Mp4OutputFormat() : new WebMOutputFormat(),
      target
    });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      trim: {
        start: clampedStartMs / 1000,
        end: clampedEndMs / 1000
      },
      copy: false,
      video: {
        codec: videoCodec,
        quality: new Quality({ bitrate: 4_000_000 }),
        hardwareAcceleration: 'prefer-hardware',
        keyFrameInterval: 1,
        forceTranscode: true,
        process: (sample) => {
          if (!canvas) {
            canvas = document.createElement('canvas');
            canvas.width = sample.displayWidth;
            canvas.height = sample.displayHeight;
            context = canvas.getContext('2d');
            if (!context) throw new Error('This browser cannot create a local replay export canvas.');
          }
          if (!context || !canvas) throw new Error('Replay export rendering is unavailable.');
          if (canvas.width !== sample.displayWidth || canvas.height !== sample.displayHeight) {
            canvas.width = sample.displayWidth;
            canvas.height = sample.displayHeight;
          }
          sample.draw(context, 0, 0, canvas.width, canvas.height);
          const sourceOffsetMs = sample.timestamp * 1000;
          const metadata = getReplayMetadataAt(clip, sourceOffsetMs);
          if (metadata && metadata.standalone === undefined) drawHistoricalScoreboard(context, canvas.width, canvas.height, metadata);
          return canvas;
        }
      },
      ...(inputAudioTrack ? {
        audio: {
          codec: audioCodec,
          quality: new Quality({ bitrate: 128_000 })
        }
      } : {})
    });
    if (!conversion.isValid) {
      throw new Error('The selected replay cannot be converted without dropping required media tracks.');
    }
    await conversion.execute();
    const bytes = target.buffer;
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength > maxOutputBytes) {
      throw new Error('The trimmed replay exceeds the local export size limit.');
    }
    const mimeType = clip.mimeType.includes('mp4') ? 'video/mp4' : 'video/webm';
    const blob = new Blob([bytes], { type: mimeType });
    const validation = await validateReplayBlob(blob);
    const expectedDurationMs = clampedEndMs - clampedStartMs;
    if (Math.abs(validation.durationMs - expectedDurationMs) > 250) {
      throw new Error(
        `Trimmed media duration differs from the selection by more than 250 ms (${Math.round(validation.durationMs)} ms output).`
      );
    }
    return { blob, durationMs: validation.durationMs, mimeType };
  } finally {
    input.dispose();
  }
}

export function createTrimmedReplayClip(
  clip: ReplayClip,
  startMs: number,
  endMs: number,
  trimmed: TrimReplayResult
): ReplayClip {
  const start = Math.max(0, Math.min(clip.durationMs, startMs));
  const end = Math.max(start, Math.min(clip.durationMs, endMs));
  const initialMetadata = getReplayMetadataAt(clip, start);
  const snapshots = clip.snapshots
    .filter((snapshot) => snapshot.offsetMs >= start && snapshot.offsetMs < end)
    .map((snapshot) => ({ ...snapshot, offsetMs: snapshot.offsetMs - start }));
  if (initialMetadata && snapshots[0]?.offsetMs !== 0) {
    snapshots.unshift({ offsetMs: 0, metadata: initialMetadata });
  }
  return {
    ...clip,
    blob: trimmed.blob,
    mimeType: trimmed.mimeType,
    durationMs: trimmed.durationMs,
    selectedStartMs: 0,
    selectedEndMs: trimmed.durationMs,
    initialMetadata,
    snapshots
  };
}

function drawHistoricalScoreboard(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  metadata: ReplayMetadata
): void {
  const fontSize = Math.max(18, Math.round(height * 0.035));
  const padding = Math.max(10, Math.round(height * 0.018));
  const barHeight = fontSize * 2.2;
  const leftName = metadata.players[0].name || 'Player 1';
  const rightName = metadata.players[1].name || 'Player 2';
  const label = `${leftName}  ${metadata.players[0].score}  —  ${metadata.players[1].score}  ${rightName}`;
  context.save();
  context.fillStyle = 'rgba(5, 9, 14, 0.86)';
  context.fillRect(0, height - barHeight, width, barHeight);
  context.font = `700 ${fontSize}px system-ui, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#ffffff';
  context.fillText(label, width / 2, height - barHeight / 2, width - padding * 2);
  context.restore();
}

export async function validateReplayBlob(blob: Blob): Promise<{ durationMs: number; mimeType: string }> {
  const { ALL_FORMATS, BlobSource, Input } = await import('mediabunny');
  const format = blob.type.includes('mp4') ? 'mp4' : 'webm';
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(blob)
  });
  try {
    if (!await input.canRead()) {
      throw new Error('The browser could not parse the encoded replay container.');
    }
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack || !await videoTrack.canDecode()) {
      throw new Error('Replay video is missing or cannot be decoded by this browser.');
    }
    const durationMs = (await videoTrack.computeDuration()) * 1000;
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      throw new Error('Replay video has no valid playable duration.');
    }
    const audioTrack = await input.getPrimaryAudioTrack();
    if (audioTrack && !await audioTrack.canDecode()) {
      throw new Error('Replay audio cannot be decoded by this browser.');
    }
    return { durationMs, mimeType: `video/${format}` };
  } finally {
    input.dispose();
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
  private videoEncoder: VideoEncoder | null = null;
  private audioEncoder: AudioEncoder | null = null;
  private videoReader: ReadableStreamDefaultReader<VideoFrame> | null = null;
  private audioReader: ReadableStreamDefaultReader<AudioData> | null = null;
  private stopped = true;
  private lastVideoKeyframeMs = Number.NEGATIVE_INFINITY;
  private videoFrameRate = 30;
  private readonly inputMetadataTimeline: Array<{ timestampMs: number; metadata: ReplayMetadata }> = [];
  private capabilities: ReplayRuntimeCapabilities = {
    supported: false,
    reason: 'Replay capabilities have not been initialized.',
    videoCodec: null,
    audioCodec: null,
    container: null
  };
  private onProgressCallback: (availableMs: number, bufferedBytes: number) => void;
  private onErrorCallback: (message: string) => void;

  constructor(
    private readonly getMetadata: () => ReplayMetadata,
    onProgress: (availableMs: number, bufferedBytes: number) => void,
    onError: (message: string) => void,
    options: RollingReplayOptions = {}
  ) {
    this.window = new RollingReplayWindow(options);
    this.onProgressCallback = onProgress;
    this.onErrorCallback = onError;
  }

  async start(stream: MediaStream): Promise<boolean> {
    if (!isReplayCaptureSupported()) {
      this.onErrorCallback('This browser does not support WebCodecs replay capture.');
      return false;
    }
    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack || videoTrack.readyState !== 'live') {
      this.onErrorCallback('Instant replay requires an active video track.');
      return false;
    }
    this.stopped = false;
    const audioTrack = stream.getAudioTracks().find((track) => track.readyState === 'live');
    this.capabilities = await detectReplayCapabilities(stream);
    if (this.stopped) return false;
    if (!this.capabilities.supported || !this.capabilities.videoCodec || !this.capabilities.container) {
      this.stopped = true;
      this.onErrorCallback(this.capabilities.reason ?? 'This device cannot capture replay media.');
      return false;
    }
    const videoSettings = videoTrack.getSettings();
    this.videoFrameRate = Math.max(1, Math.min(60, videoSettings.frameRate ?? 30));
    const width = Math.max(2, videoSettings.width ?? 1280);
    const height = Math.max(2, videoSettings.height ?? 720);
    const videoBitrate = Math.max(750_000, Math.min(5_000_000, this.window.videoBitrate));
    const videoConfig: VideoEncoderConfig = {
      codec: videoCodecString(this.capabilities.videoCodec),
      width,
      height,
      bitrate: videoBitrate,
      framerate: this.videoFrameRate,
      hardwareAcceleration: 'prefer-hardware',
      latencyMode: 'realtime'
    };
    if (!await VideoEncoder.isConfigSupported(videoConfig).then((result) => result.supported).catch(() => false)) {
      this.stopped = true;
      this.onErrorCallback('This device cannot configure the required replay video encoder.');
      return false;
    }
    let audioConfig: AudioEncoderConfig | null = null;
    if (audioTrack && this.capabilities.audioCodec && typeof AudioEncoder !== 'undefined') {
      const channels = Math.max(1, Math.min(2, audioTrack.getSettings().channelCount ?? 2));
      audioConfig = {
        codec: audioCodecString(this.capabilities.audioCodec),
        sampleRate: 48_000,
        numberOfChannels: channels,
        bitrate: 128_000
      };
      if (!await AudioEncoder.isConfigSupported(audioConfig).then((result) => result.supported).catch(() => false)) {
        this.stopped = true;
        this.onErrorCallback('This device cannot configure synchronized replay audio.');
        return false;
      }
    }
    if (this.stopped) return false;

    this.lastVideoKeyframeMs = Number.NEGATIVE_INFINITY;
    this.inputMetadataTimeline.length = 0;
    let videoDecoderConfig: VideoDecoderConfig | null = null;
    let audioDecoderConfig: AudioDecoderConfig | null = null;
    let lastVideoTimestampMs = 0;
    this.videoEncoder = new VideoEncoder({
      output: (chunk, metadata) => {
        if (this.stopped) return;
        if (metadata?.decoderConfig) {
          videoDecoderConfig = metadata.decoderConfig;
          if (audioDecoderConfig || !audioTrack) {
            this.window.setCodecConfiguration(
              this.capabilities.videoCodec!,
              this.capabilities.audioCodec,
              videoDecoderConfig,
              audioDecoderConfig
            );
          }
        }
        const durationMs = (chunk.duration ?? Math.round(1_000_000 / this.videoFrameRate)) / 1000;
        const timestampMs = chunk.timestamp / 1000;
        const latestMetadata = this.getMetadata();
        let metadataForFrame = latestMetadata.standalone !== undefined
          ? { ...latestMetadata, standalone: null } : latestMetadata;
        for (let index = this.inputMetadataTimeline.length - 1; index >= 0; index -= 1) {
          if (this.inputMetadataTimeline[index].timestampMs <= timestampMs) {
            metadataForFrame = this.inputMetadataTimeline[index].metadata;
            break;
          }
        }
        this.window.pushVideo(chunk, durationMs, metadataForFrame, videoDecoderConfig ?? undefined);
        this.onProgressCallback(this.window.availableDurationMs, this.window.byteLength);
      },
      error: (error) => this.onErrorCallback(`Replay video encoder failed: ${error.message}`)
    });
    this.videoEncoder.configure(videoConfig);

    if (audioConfig) {
      this.audioEncoder = new AudioEncoder({
        output: (chunk, metadata) => {
          if (this.stopped || !audioTrack?.enabled) return;
          if (metadata?.decoderConfig) {
            audioDecoderConfig = metadata.decoderConfig;
            if (videoDecoderConfig) {
              this.window.setCodecConfiguration(
                this.capabilities.videoCodec!,
                this.capabilities.audioCodec,
                videoDecoderConfig,
                audioDecoderConfig
              );
            }
          }
          const durationMs = (chunk.duration ?? 10_000) / 1000;
          this.window.pushAudio(chunk, durationMs, audioDecoderConfig ?? undefined);
          this.onProgressCallback(this.window.availableDurationMs, this.window.byteLength);
        },
        error: (error) => this.onErrorCallback(`Replay audio encoder failed: ${error.message}`)
      });
      this.audioEncoder.configure(audioConfig);
    }

    const videoProcessor = new MediaStreamTrackProcessor({ track: videoTrack, maxBufferSize: 2 });
    this.videoReader = videoProcessor.readable.getReader();
    if (audioTrack && this.audioEncoder) {
      const audioProcessor = new MediaStreamTrackProcessor({ track: audioTrack, maxBufferSize: 8 });
      this.audioReader = audioProcessor.readable.getReader();
      void this.pumpAudio(this.audioReader, this.audioEncoder, audioTrack);
    }
    void this.pumpVideo(
      this.videoReader,
      this.videoEncoder,
      () => lastVideoTimestampMs,
      (timestamp) => { lastVideoTimestampMs = timestamp; }
    );
    return true;
  }

  async capture(requestedDurationMs?: number): Promise<ReplayClip | null> {
    if (this.stopped || !this.capabilities.supported) return null;
    const clip = await this.window.capture(requestedDurationMs);
    return this.stopped ? null : clip;
  }

  async stop(): Promise<void> {
    if (this.stopped) {
      this.window.clear();
      this.inputMetadataTimeline.length = 0;
      this.onProgressCallback(0, 0);
      return;
    }
    this.stopped = true;
    const videoReader = this.videoReader;
    const audioReader = this.audioReader;
    this.videoReader = null;
    this.audioReader = null;
    await Promise.all([
      videoReader?.cancel().catch(() => undefined),
      audioReader?.cancel().catch(() => undefined)
    ]);
    videoReader?.releaseLock();
    audioReader?.releaseLock();
    const encoders = [this.videoEncoder, this.audioEncoder].filter(
      (encoder): encoder is VideoEncoder | AudioEncoder => Boolean(encoder)
    );
    this.videoEncoder = null;
    this.audioEncoder = null;
    await Promise.all(encoders.map(async (encoder) => {
      try {
        if (encoder.state === 'configured') await encoder.flush();
        if (encoder.state !== 'closed') encoder.close();
      } catch {
        if (encoder.state !== 'closed') encoder.close();
      }
    }));
    this.window.clear();
    this.onProgressCallback(0, 0);
  }

  private async pumpVideo(
    reader: ReadableStreamDefaultReader<VideoFrame>,
    encoder: VideoEncoder,
    _getLastTimestamp: () => number,
    setLastTimestamp: (timestamp: number) => void
  ): Promise<void> {
    let lastMetadataSignature = '';
    let stableMetadata = this.getMetadata();
    try {
      while (!this.stopped) {
        const { done, value: frame } = await reader.read();
        if (done || !frame) break;
        try {
          while (encoder.encodeQueueSize > 4 && !this.stopped) await new Promise((resolve) => setTimeout(resolve, 4));
          if (this.stopped || encoder.state !== 'configured') continue;
          const timestampMs = frame.timestamp / 1000;
          const currentMetadata = this.getMetadata();
          const signature = JSON.stringify(currentMetadata);
          if (signature !== lastMetadataSignature) {
            lastMetadataSignature = signature;
            stableMetadata = currentMetadata;
          }
          const lastMetadata = this.inputMetadataTimeline[this.inputMetadataTimeline.length - 1];
          if (!lastMetadata || lastMetadata.metadata !== stableMetadata) {
            this.inputMetadataTimeline.push({ timestampMs, metadata: stableMetadata });
            while (
              this.inputMetadataTimeline.length > 1 &&
              this.inputMetadataTimeline[1].timestampMs < timestampMs - this.window.maxDurationMs
            ) {
              this.inputMetadataTimeline.shift();
            }
            while (this.inputMetadataTimeline.length > 128) {
              this.inputMetadataTimeline.shift();
            }
          }
          const forceKeyFrame = timestampMs - this.lastVideoKeyframeMs >= this.window.keyFrameIntervalMs;
          encoder.encode(frame, { keyFrame: forceKeyFrame });
          if (forceKeyFrame) this.lastVideoKeyframeMs = timestampMs;
          setLastTimestamp(timestampMs);
        } finally {
          frame.close();
        }
      }
    } catch (error) {
      if (!this.stopped) {
        this.onErrorCallback(error instanceof Error ? `Replay video capture failed: ${error.message}` : 'Replay video capture failed.');
      }
    }
  }

  private async pumpAudio(reader: ReadableStreamDefaultReader<AudioData>, encoder: AudioEncoder, track: MediaStreamTrack): Promise<void> {
    try {
      while (!this.stopped) {
        const { done, value: sample } = await reader.read();
        if (done || !sample) break;
        try {
          while (encoder.encodeQueueSize > 8 && !this.stopped) await new Promise((resolve) => setTimeout(resolve, 4));
          if (this.stopped || !track.enabled || track.readyState !== 'live' || encoder.state !== 'configured') continue;
          encoder.encode(sample);
        } finally {
          sample.close();
        }
      }
    } catch (error) {
      if (!this.stopped) {
        this.onErrorCallback(error instanceof Error ? `Replay audio capture failed: ${error.message}` : 'Replay audio capture failed.');
      }
    }
  }
}
export interface ReplayStandaloneScore {
  revision: number;
  gameType: StandaloneMatchDetails['gameType'];
  status: StandaloneMatchStatus;
  breaker: MatchPlayer;
  winner: MatchPlayer | null;
  players: [{ name: string; comment?: string; raceTo: number; score: number }, { name: string; comment?: string; raceTo: number; score: number }];
}

export function replayStandaloneScore(match: StoredStandaloneMatch): ReplayStandaloneScore {
  const player = (index: 0 | 1) => ({
    name: match.details.players[index].name,
    comment: match.details.players[index].comment,
    raceTo: match.details.players[index].raceTo,
    score: match.score.scores[index]
  });
  return {
    revision: match.version, gameType: match.details.gameType, status: match.status,
    breaker: match.score.breaker, winner: match.score.winner, players: [player(0), player(1)]
  };
}
