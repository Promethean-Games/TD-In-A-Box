// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash, webcrypto } from 'node:crypto';
import { disableTournamentPush, enableTournamentPush, sendTournamentPushTest } from './tournamentPush';

const state = vi.hoisted(() => ({
  rpc: vi.fn(),
  invoke: vi.fn(),
  subscribe: vi.fn(),
  getSubscription: vi.fn(),
  register: vi.fn()
}));
vi.mock('./supabase', () => ({ supabase: { rpc: state.rpc, functions: { invoke: state.invoke } } }));

beforeEach(() => {
  vi.stubEnv('VITE_WEB_PUSH_PUBLIC_KEY', 'A'.repeat(87));
  vi.stubEnv('VITE_PORTAL_TARGET', 'directors');
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', function PushManager() {});
  vi.stubGlobal('Notification', { requestPermission: vi.fn().mockResolvedValue('granted') });
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('MessageChannel', class {
    port1: { onmessage: ((event: { data: { ok: boolean } }) => void) | null; close: () => void } = { onmessage: null, close: () => {} };
    port2 = { respond: () => this.port1.onmessage?.({ data: { ok: true } }) };
  });
  const registration = {
    active: { postMessage: (_message: unknown, ports: { respond: () => void }[]) => ports[0].respond() },
    pushManager: { subscribe: state.subscribe, getSubscription: state.getSubscription }
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true, value: { register: state.register.mockResolvedValue(registration), ready: Promise.resolve(registration),
      getRegistration: vi.fn().mockResolvedValue(registration) }
  });
  state.getSubscription.mockResolvedValue(null);
  state.subscribe.mockResolvedValue({ toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/a',
    keys: { p256dh: 'public', auth: 'auth' } }), unsubscribe: vi.fn() });
  state.rpc.mockResolvedValue({ error: null, data: createHash('sha256').update('private').digest('hex') });
  state.invoke.mockResolvedValue({ data: { ok: true }, error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('tournament browser push', () => {
  it('requests permission and associates the subscription with the private credential', async () => {
    await enableTournamentPush('private');
    expect(state.register).toHaveBeenCalledWith('/director-service-worker.js');
    expect(Notification.requestPermission).toHaveBeenCalled();
    expect(state.subscribe).toHaveBeenCalledOnce();
    expect(state.rpc).toHaveBeenCalledWith('save_tournament_push_subscription', {
      p_credential: 'private', p_endpoint: 'https://fcm.googleapis.com/fcm/send/a',
      p_p256dh: 'public', p_auth: 'auth'
    });
  });

  it('does not enroll after permission is denied', async () => {
    vi.mocked(Notification.requestPermission).mockResolvedValue('denied');
    await expect(enableTournamentPush('private')).rejects.toThrow('not granted');
    expect(state.subscribe).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it('removes only this tournament association and sends a scoped test request', async () => {
    await disableTournamentPush('private');
    expect(state.rpc).toHaveBeenCalledWith('remove_tournament_push_subscription', { p_credential: 'private' });
    await sendTournamentPushTest('private');
    expect(state.invoke).toHaveBeenCalledWith('tournament-push', { body: { action: 'test', credential: 'private' } });
  });
});
