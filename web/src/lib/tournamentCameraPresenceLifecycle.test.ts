import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemotePhoneCameraSession } from './remoteCameraPairing';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  sessions: [] as RemotePhoneCameraSession[]
}));
vi.mock('./supabase', () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock('./remoteCameraPairing', () => ({ getRemotePhoneCameraSessions: () => mocks.sessions }));
import {
  clearTournamentNetworkCameraPresence,
  stopTournamentCameraPresence,
  stopTournamentCameraPresenceForOtherUser,
  updateTournamentCameraPresence
} from './tournamentCameraPresence';

const emptySnapshot = { connectedIds: [], selectedId: '', activeStream: null, networkPlaying: false };

describe('camera presence lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setInterval, clearInterval, dispatchEvent: vi.fn() });
    mocks.sessions.length = 0;
    mocks.rpc.mockReset().mockResolvedValue({ error: null });
  });

  afterEach(async () => {
    stopTournamentCameraPresence();
    await vi.advanceTimersByTimeAsync(0);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('continues tracking phone sessions after the tournament page stops updating', async () => {
    updateTournamentCameraPresence('tournament', 'owner', emptySnapshot);
    mocks.sessions.push({
      cameraId: 'remote-phone-1',
      status: 'connected',
      stream: { getVideoTracks: () => [{ readyState: 'live' }] } as MediaStream,
      deviceStatus: null,
      pairCode: '',
      setPreviewState: () => {},
      stop: async () => {}
    });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocks.rpc).toHaveBeenLastCalledWith('report_tournament_camera_presence', expect.objectContaining({
      p_tournament_id: 'tournament', p_camera_count: 1
    }));
    mocks.sessions.length = 0;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocks.rpc).toHaveBeenLastCalledWith('report_tournament_camera_presence', expect.objectContaining({
      p_tournament_id: 'tournament', p_camera_count: 0
    }));
  });

  it('clears a network preview on unmount and stops reporting after an account switch', async () => {
    updateTournamentCameraPresence('tournament', 'owner', {
      connectedIds: ['network'], selectedId: 'network', activeStream: null, networkPlaying: true
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.rpc).toHaveBeenLastCalledWith('report_tournament_camera_presence', expect.objectContaining({ p_camera_count: 1 }));
    clearTournamentNetworkCameraPresence('tournament');
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.rpc).toHaveBeenLastCalledWith('report_tournament_camera_presence', expect.objectContaining({ p_camera_count: 0 }));
    updateTournamentCameraPresence('tournament', 'owner', {
      connectedIds: ['network'], selectedId: 'network', activeStream: null, networkPlaying: true
    });
    await vi.advanceTimersByTimeAsync(0);
    stopTournamentCameraPresenceForOtherUser('another-owner');
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.rpc).toHaveBeenLastCalledWith('report_tournament_camera_presence', expect.objectContaining({ p_camera_count: 0 }));
    mocks.rpc.mockClear();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
