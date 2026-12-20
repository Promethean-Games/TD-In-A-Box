import type { BroadcastOverlayFrame } from '@/lib/broadcast';
import type { TdBroadcastLogos } from '@/lib/tdBroadcastLogos';

export const REMOTE_PREVIEW_CHANNEL = 'broadcast-preview';

export interface RemoteCameraPreviewState {
  aspectRatio: number;
  stageWidth: number;
  viewportWidth: number;
  frame: BroadcastOverlayFrame | null;
  tdLogos?: TdBroadcastLogos | null;
  isSelected: boolean;
  available: boolean;
}

const CHUNK_SIZE = 8000;
const MAX_MESSAGE_LENGTH = 8 * 1024 * 1024;
const BUFFER_LIMIT = 256 * 1024;

export function createPreviewStateSender(channel: RTCDataChannel) {
  let pending: string[] = [];
  let lastState = '';
  channel.bufferedAmountLowThreshold = BUFFER_LIMIT / 2;

  const flush = () => {
    try {
      while (channel.readyState === 'open' && pending.length && channel.bufferedAmount < BUFFER_LIMIT) {
        channel.send(pending.shift()!);
      }
    } catch (error) {
      pending = [];
      console.error('Unable to synchronize remote camera preview.', error);
      channel.close();
    }
  };
  channel.addEventListener('bufferedamountlow', flush);

  return (state: RemoteCameraPreviewState) => {
    const serialized = JSON.stringify(state);
    if (serialized.length > MAX_MESSAGE_LENGTH) {
      console.error('Remote camera preview overlay is too large to synchronize.');
      channel.close();
      return;
    }
    if (serialized === lastState) return;
    lastState = serialized;
    const parts = Math.ceil(serialized.length / CHUNK_SIZE);
    pending.push(JSON.stringify({ parts }));
    for (let index = 0; index < parts; index += 1) {
      pending.push(serialized.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE));
    }
    flush();
  };
}

function isPreviewState(value: unknown): value is RemoteCameraPreviewState {
  if (!value || typeof value !== 'object') return false;
  const state = value as Record<string, unknown>;
  if (typeof state.aspectRatio !== 'number' || !Number.isFinite(state.aspectRatio) ||
      state.aspectRatio <= 0 || state.aspectRatio > 10 ||
      typeof state.stageWidth !== 'number' || !Number.isFinite(state.stageWidth) ||
      state.stageWidth <= 0 || state.stageWidth > 10000 ||
      typeof state.viewportWidth !== 'number' || !Number.isFinite(state.viewportWidth) ||
      state.viewportWidth <= 0 || state.viewportWidth > 10000 ||
      typeof state.isSelected !== 'boolean' || typeof state.available !== 'boolean') return false;
  if (state.tdLogos !== undefined && state.tdLogos !== null) {
    if (typeof state.tdLogos !== 'object') return false;
    const logos = state.tdLogos as Record<string, unknown>;
    if (![logos.top_center_path, logos.bottom_right_path].every(
      (path) => path === null || (typeof path === 'string' && path.length <= 100)
    )) return false;
  }
  if (state.frame === null) return true;
  if (!state.frame || typeof state.frame !== 'object') return false;
  const frame = state.frame as Record<string, unknown>;
  return typeof frame.id === 'string' && typeof frame.kind === 'string' &&
    ['SPONSOR', 'LEADERBOARD', 'RACE', 'CUSTOM', 'DEFAULT'].includes(frame.kind) &&
    typeof frame.label === 'string' && typeof frame.durationSeconds === 'number' && Number.isFinite(frame.durationSeconds) &&
    typeof frame.title === 'string' && typeof frame.subtitle === 'string' &&
    (frame.caption === undefined || typeof frame.caption === 'string') &&
    (frame.logoDataUrl === undefined || typeof frame.logoDataUrl === 'string') &&
    (frame.showScores === undefined || typeof frame.showScores === 'boolean') &&
    (frame.matchLabel === undefined || (typeof frame.matchLabel === 'string' && frame.matchLabel.length <= 120)) &&
    (frame.raceTo === undefined || (typeof frame.raceTo === 'number' && Number.isInteger(frame.raceTo) && frame.raceTo >= 1 && frame.raceTo <= 11)) &&
    (frame.players === undefined || (Array.isArray(frame.players) && frame.players.length === 2 &&
      frame.players.every((player: unknown) => {
        if (!player || typeof player !== 'object') return false;
        const entry = player as Record<string, unknown>;
        return typeof entry.id === 'string' && typeof entry.name === 'string' && typeof entry.score === 'number';
      })));
}

export function createPreviewStateReceiver(onState: (state: RemoteCameraPreviewState) => void) {
  let remaining = 0;
  let contents = '';
  return (data: unknown) => {
    if (typeof data !== 'string') return;
    if (remaining === 0) {
      try {
        const header: unknown = JSON.parse(data);
        if (!header || typeof header !== 'object' || !('parts' in header) ||
            typeof header.parts !== 'number' || !Number.isInteger(header.parts) ||
            header.parts < 1 || header.parts > Math.ceil(MAX_MESSAGE_LENGTH / CHUNK_SIZE)) return;
        remaining = header.parts;
        contents = '';
      } catch {
        console.error('Invalid remote camera preview header.');
      }
      return;
    }
    contents += data;
    remaining -= 1;
    if (contents.length > MAX_MESSAGE_LENGTH) {
      remaining = 0;
      contents = '';
      console.error('Remote camera preview overlay exceeds the size limit.');
      return;
    }
    if (remaining === 0) {
      try {
        const state: unknown = JSON.parse(contents);
        if (isPreviewState(state)) onState(state);
        else console.error('Invalid remote camera preview state.');
      } catch {
        console.error('Invalid remote camera preview data.');
      }
      contents = '';
    }
  };
}
