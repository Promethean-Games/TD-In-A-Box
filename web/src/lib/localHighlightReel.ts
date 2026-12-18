import { getReplayMetadataAt, validateReplayBlob, type ReplayClip } from '@/lib/instantReplay';
import type { SavedLocalHighlight } from '@/lib/localHighlights';

export interface HighlightReelSegment {
  highlight: SavedLocalHighlight;
  playbackSpeed: 1 | 0.5;
}

export interface LocalHighlightReelOptions {
  segments: HighlightReelSegment[];
  tournamentName: string;
  venue: string;
  date: string;
  champion: string;
  includeIntroduction: boolean;
  signal: AbortSignal;
  onProgress: (progress: number) => void;
  maxOutputBytes?: number;
}

export interface LocalHighlightReel {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  estimatedDurationMs: number;
}

const REEL_WIDTH = 1920;
const REEL_HEIGHT = 1080;
const TITLE_CARD_DURATION_MS = 2_000;
const DEFAULT_MAX_OUTPUT_BYTES = 256 * 1024 * 1024;
const OUTPUT_TYPES = [
  'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm'
];

export function estimateHighlightReelDurationMs(
  segments: HighlightReelSegment[],
  includeIntroduction: boolean
): number {
  if (segments.length === 0) return 0;
  return segments.reduce((duration, segment) => {
    const clip = segment.highlight;
    const selectedDuration = Math.max(0, clip.selectedEndMs - clip.selectedStartMs);
    return duration + selectedDuration / segment.playbackSpeed;
  }, includeIntroduction ? TITLE_CARD_DURATION_MS * 2 : TITLE_CARD_DURATION_MS);
}

function createReplayClip(highlight: SavedLocalHighlight): ReplayClip {
  return {
    id: highlight.id,
    blob: highlight.blob,
    mimeType: highlight.mimeType,
    capturedAt: highlight.capturedAt,
    durationMs: highlight.durationMs,
    selectedStartMs: highlight.selectedStartMs,
    selectedEndMs: highlight.selectedEndMs,
    initialMetadata: highlight.initialMetadata,
    snapshots: highlight.snapshots
  };
}

function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('Highlight reel export was cancelled.', 'AbortError');
}

function waitForVideoEvent(video: HTMLVideoElement, eventName: 'loadedmetadata' | 'seeked', signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new DOMException('Highlight reel export was cancelled.', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error('Timed out while preparing a saved highlight for reel export.'));
    }, 30_000);
    const cleanup = () => {
      window.clearTimeout(timeout);
      video.removeEventListener(eventName, onReady);
      video.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    };
    const onReady = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('A saved highlight could not be decoded for reel export.'));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Highlight reel export was cancelled.', 'AbortError'));
    };
    video.addEventListener(eventName, onReady, { once: true });
    video.addEventListener('error', onError, { once: true });
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function drawTitleCard(
  context: CanvasRenderingContext2D,
  title: string,
  venue: string,
  date: string,
  champion: string,
  isOutro = false
): void {
  context.fillStyle = '#07111c';
  context.fillRect(0, 0, REEL_WIDTH, REEL_HEIGHT);
  context.fillStyle = '#e9b64d';
  context.fillRect(0, REEL_HEIGHT * 0.68, REEL_WIDTH, 8);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#ffffff';
  context.font = '700 82px system-ui, sans-serif';
  context.fillText(isOutro ? 'WatchTDTV.com' : title || 'Tournament Highlights', REEL_WIDTH / 2, REEL_HEIGHT * 0.42, REEL_WIDTH - 160);
  context.font = '500 42px system-ui, sans-serif';
  context.fillStyle = '#d5dfeb';
  if (!isOutro) {
    const details = [venue, date].filter(Boolean).join(' · ');
    if (details) context.fillText(details, REEL_WIDTH / 2, REEL_HEIGHT * 0.53, REEL_WIDTH - 160);
    if (champion) {
      context.font = '700 48px system-ui, sans-serif';
      context.fillStyle = '#f2c767';
      context.fillText(`Champion: ${champion}`, REEL_WIDTH / 2, REEL_HEIGHT * 0.61, REEL_WIDTH - 160);
    }
  }
}

function drawVideoFrame(
  context: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  highlight: SavedLocalHighlight
): void {
  context.fillStyle = '#000000';
  context.fillRect(0, 0, REEL_WIDTH, REEL_HEIGHT);
  if (!video.videoWidth || !video.videoHeight) return;
  const scale = Math.min(REEL_WIDTH / video.videoWidth, REEL_HEIGHT / video.videoHeight);
  const width = video.videoWidth * scale;
  const height = video.videoHeight * scale;
  const x = (REEL_WIDTH - width) / 2;
  const y = (REEL_HEIGHT - height) / 2;
  context.drawImage(video, x, y, width, height);
  const metadata = getReplayMetadataAt(createReplayClip(highlight), video.currentTime * 1000);
  if (!metadata) return;
  const fontSize = 34;
  const barHeight = 86;
  context.fillStyle = 'rgba(5, 9, 14, 0.86)';
  context.fillRect(0, REEL_HEIGHT - barHeight, REEL_WIDTH, barHeight);
  context.font = `700 ${fontSize}px system-ui, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#ffffff';
  context.fillText(
    `${metadata.players[0].name}  ${metadata.players[0].score}  —  ${metadata.players[1].score}  ${metadata.players[1].name}`,
    REEL_WIDTH / 2,
    REEL_HEIGHT - barHeight / 2,
    REEL_WIDTH - 80
  );
}

export async function createLocalHighlightReel(
  options: LocalHighlightReelOptions
): Promise<LocalHighlightReel> {
  const { segments, signal, onProgress } = options;
  if (segments.length === 0) throw new Error('Select at least one saved highlight for the reel.');
  if (typeof MediaRecorder === 'undefined' || typeof AudioContext === 'undefined') {
    throw new Error('This browser does not support local reel recording and audio synchronization.');
  }
  const supportedType = OUTPUT_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  if (!supportedType) throw new Error('This browser cannot encode a playable local highlight reel.');

  const expectedDurationMs = estimateHighlightReelDurationMs(segments, options.includeIntroduction);
  const canvas = document.createElement('canvas');
  canvas.width = REEL_WIDTH;
  canvas.height = REEL_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot create a reel export canvas.');
  if (typeof canvas.captureStream !== 'function') {
    throw new Error('This browser cannot capture the local reel export canvas.');
  }
  const canvasStream = canvas.captureStream(30);
  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'auto';
  const audioContext = new AudioContext();
  const audioDestination = audioContext.createMediaStreamDestination();
  const audioSource = audioContext.createMediaElementSource(video);
  audioSource.connect(audioDestination);
  const audioTrack = audioDestination.stream.getAudioTracks()[0];
  if (audioTrack) canvasStream.addTrack(audioTrack);

  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const chunks: Blob[] = [];
  let totalBytes = 0;
  let recorderError: Error | null = null;
  let animationFrame = 0;
  const urls: string[] = [];
  const recorder = new MediaRecorder(canvasStream, {
    mimeType: supportedType,
    videoBitsPerSecond: 4_000_000,
    audioBitsPerSecond: 128_000
  });
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => {
      recorderError = new Error('The browser failed while encoding the local highlight reel.');
      reject(recorderError);
    };
    recorder.ondataavailable = (event) => {
      if (!event.data.size) return;
      totalBytes += event.data.size;
      if (totalBytes > maxOutputBytes) {
        recorderError = new Error('The local highlight reel exceeds the 256 MiB export limit.');
        if (recorder.state !== 'inactive') recorder.stop();
        return;
      }
      chunks.push(event.data);
    };
  });
  void stopped.catch(() => undefined);

  let completedMs = 0;
  let activeHighlight: SavedLocalHighlight | null = null;
  const checkExportState = () => {
    assertNotAborted(signal);
    if (recorderError) throw recorderError;
  };
  const reportProgress = (currentMs = 0) => {
    onProgress(Math.min(1, (completedMs + currentMs) / Math.max(1, expectedDurationMs)));
  };
  const render = () => {
    if (activeHighlight && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      drawVideoFrame(context, video, activeHighlight);
    }
    animationFrame = window.requestAnimationFrame(render);
  };
  const playTitleCard = async (durationMs: number, title: string, isOutro = false) => {
    drawTitleCard(context, title, options.venue, options.date, options.champion, isOutro);
    const end = performance.now() + durationMs;
    while (performance.now() < end) {
      checkExportState();
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    }
    completedMs += durationMs;
    reportProgress();
  };

  try {
    checkExportState();
    await audioContext.resume();
    recorder.start(1_000);
    animationFrame = window.requestAnimationFrame(render);
    if (options.includeIntroduction) {
      await playTitleCard(TITLE_CARD_DURATION_MS, options.tournamentName);
    }
    for (const [index, segment] of segments.entries()) {
      checkExportState();
      const url = URL.createObjectURL(segment.highlight.blob);
      urls[index] = url;
      activeHighlight = segment.highlight;
      video.pause();
      video.src = url;
      video.load();
      await waitForVideoEvent(video, 'loadedmetadata', signal);
      const startSeconds = Math.max(0, segment.highlight.selectedStartMs / 1000);
      const endSeconds = Math.min(video.duration, segment.highlight.selectedEndMs / 1000);
      if (endSeconds - startSeconds < 0.25) throw new Error(`"${segment.highlight.title}" has no valid selected video range.`);
      if (Math.abs(video.currentTime - startSeconds) > 0.001) {
        const seeked = waitForVideoEvent(video, 'seeked', signal);
        video.currentTime = startSeconds;
        await seeked;
      }
      video.playbackRate = segment.playbackSpeed;
      const mediaDurationMs = (endSeconds - startSeconds) * 1000 / segment.playbackSpeed;
      await video.play();
      while (video.currentTime < endSeconds) {
        checkExportState();
        reportProgress(Math.max(0, video.currentTime - startSeconds) * 1000 / segment.playbackSpeed);
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      }
      video.pause();
      activeHighlight = null;
      completedMs += mediaDurationMs;
      reportProgress();
    }
    await playTitleCard(TITLE_CARD_DURATION_MS, 'WatchTDTV.com', true);
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    if (recorderError) throw recorderError;
    const blob = new Blob(chunks, { type: recorder.mimeType || supportedType });
    if (blob.size === 0 || blob.size > maxOutputBytes) {
      throw new Error('The local highlight reel is empty or exceeds the export size limit.');
    }
    const validation = await validateReplayBlob(blob);
    onProgress(1);
    return {
      blob,
      mimeType: validation.mimeType,
      durationMs: validation.durationMs,
      estimatedDurationMs: expectedDurationMs
    };
  } catch (error) {
    if (recorder.state !== 'inactive') {
      recorder.stop();
      await stopped.catch(() => undefined);
    }
    throw error;
  } finally {
    window.cancelAnimationFrame(animationFrame);
    video.pause();
    video.removeAttribute('src');
    video.load();
    urls.forEach((url) => URL.revokeObjectURL(url));
    canvasStream.getTracks().forEach((track) => track.stop());
    audioDestination.stream.getTracks().forEach((track) => track.stop());
    audioSource.disconnect();
    await audioContext.close();
  }
}
